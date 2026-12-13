"""Claude-Blöcke für Live-Stream und Sitzungswiedergabe in Laufereignisse übersetzen."""


def _werkzeug_ereignis(block, parent=None) -> dict:
    ev = {"type": "tool", "id": block.get("id"), "name": block.get("name", "?"),
          "input": block.get("input", {})}
    if parent:
        # Ein Schritt des Helfers mit dieser tool_use_id, nicht des Assistenten.
        ev["parent"] = parent
    return ev


def _ergebnis_ereignis(block, parent=None) -> dict:
    c = block.get("content")
    if isinstance(c, list):
        c = "\n".join(x.get("text", "") for x in c if isinstance(x, dict))
    ev = {"type": "tool_result", "id": block.get("tool_use_id"), "content": str(c)[:6000],
          "is_error": bool(block.get("is_error"))}
    if parent:
        ev["parent"] = parent
    return ev


# task_notification nennt, wie ein Helfer endete; nur "completed" ist ein Erfolg
# (sonst failed, killed, stopped, cancelled — gesehen in claude 2.1.294).
def _helfer_ereignis(run, ev):
    """system/task_* -> Ereignis `helfer` für die Hologramme im Raum, oder None.

    Dieselben task_*-Meldungen schickt claude auch für Bash im Hintergrund; ein
    Helfer ist nur, was als Agent (local_agent) startet. Fortschritt und Ende
    gibt es deshalb nur für Helfer, deren Start hier durchkam."""
    sub, hid = ev.get("subtype"), ev.get("tool_use_id")
    if not hid:
        return None
    if sub == "task_started":
        if ev.get("task_type") != "local_agent" and not ev.get("subagent_type"):
            return None
        run.helfer.add(hid)
        return {"type": "helfer", "id": hid, "stand": "start",
                "beschreibung": str(ev.get("description") or ""),
                "typ": str(ev.get("subagent_type") or ""),
                "hintergrund": bool(ev.get("is_backgrounded"))}
    if hid not in run.helfer:
        return None
    if sub == "task_progress":
        return {"type": "helfer", "id": hid, "stand": "laeuft",
                "detail": str(ev.get("description") or ""),
                "werkzeug": str(ev.get("last_tool_name") or "")}
    if sub == "task_notification":
        run.helfer.discard(hid)
        return {"type": "helfer", "id": hid,
                "stand": "fertig" if ev.get("status") == "completed" else "fehler"}
    return None
