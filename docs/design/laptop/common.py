TOKENS = """:root{--color-background:#F5F7F8;--color-surface:#FFFFFF;--color-sunken:#EEF1F3;--color-line:#E2E7E9;--color-line-strong:#C9D1D4;--color-muted:#56656A;--color-disabled:#7F8E94;--color-ink:#0E1A1C;--color-teal:#00C2B8;--color-on-teal:#062F2C;--color-teal-ink:#00756E;--color-mint:#E6F6F4;--color-running:#17805A;--color-hold:#F59E0B;--color-warn-ink:#9A6200;--color-warn-surface:#FFF6E5;--color-alarm:#C23B3B;--color-alarm-surface:#FDF1F0;--color-axis-x:#C2410C;--color-axis-y:#6D28D9;--color-axis-z:#1D4ED8;--radius-control:8px;--radius-panel:12px;--radius-chip:999px}
*{box-sizing:border-box;margin:0}body{margin:0}div,span{font-family:Inter,system-ui,sans-serif}"""

def nav(active, jobs_badge="1"):
    items = ["Prepare","Operate","Jobs","CAM","Tools"]
    out=[]
    for it in items:
        badge = f'<span style="font-family:\'JetBrains Mono\';font-size:12px;font-weight:600;padding:1px 6px;border-radius:999px;background:var(--color-warn-surface);color:var(--color-warn-ink)">{jobs_badge}</span>' if it=="Jobs" and jobs_badge else ""
        if it==active:
            out.append(f'<div style="display:flex;gap:6px;align-items:center;padding:7px 14px;border-radius:6px;background:var(--color-surface);font-size:14px;font-weight:600;box-shadow:0 1px 2px rgba(14,26,28,0.08)">{it}{badge}</div>')
        else:
            out.append(f'<div style="display:flex;gap:6px;align-items:center;padding:7px 14px;font-size:14px;font-weight:500;color:var(--color-muted)">{it}{badge}</div>')
    return '<div layer-name="Nav" style="display:flex;gap:2px;padding:3px;background:var(--color-sunken);border-radius:var(--radius-control)">'+"".join(out)+'</div>'

def mode_chip(mode="sim", open_=False):
    if mode=="sim":
        return f'<div layer-name="Mode" style="display:flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1.5px dashed var(--color-teal-ink);border-radius:999px;background:var(--color-mint);color:var(--color-teal-ink);font-size:12px;font-weight:700;letter-spacing:0.06em;{"box-shadow:0 0 0 3px rgba(0,194,184,0.35);" if open_ else ""}">SIMULATION<span style="font-size:10px">▾</span></div>'
    return '<div layer-name="Mode" style="display:flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:999px;background:var(--color-ink);color:#FFFFFF;font-size:12px;font-weight:700;letter-spacing:0.06em">LIVE · COM3<span style="font-size:10px">▾</span></div>'

def state_chip(state):
    styles={"IDLE":("var(--color-sunken)","var(--color-ink)","var(--color-muted)"),
            "RUNNING":("var(--color-running)","#FFFFFF","#FFFFFF"),
            "DISCONNECTED":("var(--color-surface)","var(--color-muted)","var(--color-disabled)"),
            "HOLD":("var(--color-hold)","var(--color-ink)","var(--color-ink)")}
    bg,fg,dot=styles[state]
    border = "border:1px solid var(--color-line-strong);" if state=="DISCONNECTED" else ""
    return f'<div layer-name="State" style="display:flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:999px;{border}background:{bg};color:{fg};font-size:12px;font-weight:700;letter-spacing:0.06em"><div style="width:7px;height:7px;border-radius:999px;background:{dot}"></div>{state}</div>'

def ready_chip(kind):
    if kind=="ready":
        return '<div layer-name="Ready" style="display:flex;align-items:center;height:28px;padding:0 10px;border-radius:999px;background:var(--color-mint);color:var(--color-teal-ink);font-size:12px;font-weight:700;letter-spacing:0.06em">READY</div>'
    if kind=="none": return ""
    return '<div layer-name="Ready" style="display:flex;align-items:center;height:28px;padding:0 10px;border-radius:999px;background:var(--color-warn-surface);color:var(--color-warn-ink);font-size:12px;font-weight:700;letter-spacing:0.06em">NOT READY</div>'

GEAR='<div layer-name="Settings" style="width:36px;height:36px;display:flex;align-items:center;justify-content:center;border:1px solid var(--color-line-strong);border-radius:var(--radius-control)"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#0E1A1C" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 2.7-1.1V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/></svg></div>'

def header(active, state="IDLE", ready="not", mode="sim", open_=False, badge="1"):
    return f'''<div layer-name="Header" style="display:flex;align-items:center;gap:16px;height:52px;padding:0 12px 0 16px;background:var(--color-surface);border-bottom:1px solid var(--color-line);flex-shrink:0">
<div layer-name="Logo" style="display:flex;align-items:baseline;gap:6px;width:120px;flex-shrink:0"><span style="font-size:19px;font-weight:500;letter-spacing:0.02em">envisix</span><span style="font-size:19px;font-weight:700;color:var(--color-teal-ink)">cnc</span></div>
{nav(active,badge)}<div style="flex:1"></div>{mode_chip(mode,open_)}
<div layer-name="Server" style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:500;color:var(--color-muted)"><div style="width:8px;height:8px;border-radius:999px;background:var(--color-running)"></div>Server</div>
{state_chip(state)}{ready_chip(ready)}{GEAR}</div>'''

def btn(label, kind, h=48):
    k={"off":"background:var(--color-sunken);color:var(--color-disabled)",
       "hold":"background:var(--color-hold);color:var(--color-ink)",
       "stop":"background:var(--color-alarm);color:#FFFFFF",
       "out":"border:1px solid var(--color-ink);color:var(--color-ink)",
       "teal":"background:var(--color-teal);color:var(--color-on-teal)"}[kind]
    return f'<div style="height:{h}px;padding:0 16px;display:flex;align-items:center;gap:8px;border-radius:var(--radius-control);font-size:15px;font-weight:600;white-space:nowrap;{k}">{label}</div>'

def bar(job="No job running", running=False, console_open=False):
    hold = btn("❚❚ Feed hold","hold" if running else "off")
    stop = btn("⊗ Software stop","stop" if running else "off")
    cons = "background:var(--color-ink);color:#FFFFFF;" if console_open else "border:1px solid var(--color-line-strong);"
    return f'''<div layer-name="Execution bar" style="display:flex;align-items:center;gap:8px;height:64px;padding:0 12px 0 16px;background:var(--color-surface);border-top:1px solid var(--color-line);flex-shrink:0">
<div style="display:flex;flex-direction:column;gap:1px;width:150px;flex-shrink:0"><span style="font-size:12px;font-weight:600;letter-spacing:0.06em;color:var(--color-muted)">EXECUTION</span><span style="font-size:14px;font-weight:600;white-space:nowrap">{job}</span></div>
<div style="width:1px;height:36px;background:var(--color-line)"></div>
<div style="display:flex;align-items:center;gap:6px;padding-left:8px"><span style="font-size:12px;font-weight:600;letter-spacing:0.06em;color:var(--color-muted)">FEED</span><div style="width:28px;height:28px;border:1px solid var(--color-line-strong);border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:15px">−</div><span style="font-family:'JetBrains Mono';font-size:14px;font-weight:600;width:44px;text-align:center">100%</span><div style="width:28px;height:28px;border:1px solid var(--color-line-strong);border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:15px">+</div></div>
<div layer-name="Console button" style="width:40px;height:40px;{cons}border-radius:var(--radius-control);display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono';font-size:14px;font-weight:600">&gt;_</div>
<div style="flex:1"></div>{hold}{btn("▷ Resume","off")}<div style="width:12px"></div>{stop}{btn("↺ Reset","out")}
<span style="width:110px;font-size:12px;line-height:15px;color:var(--color-muted);padding-left:4px">Physical E-stop is hardware only.</span></div>'''

def panel(title, right="", body="", extra="", name=None):
    return f'''<div layer-name="{name or title}" style="display:flex;flex-direction:column;background:var(--color-surface);border:1px solid var(--color-line);border-radius:var(--radius-panel);{extra}">
<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 14px;border-bottom:1px solid var(--color-line);flex-shrink:0"><span style="font-size:15px;font-weight:600">{title}</span>{right}</div>{body}</div>'''

def page(name, inner):
    return f'<div layer-name="{name}" style="width:1280px;height:680px;display:flex;flex-direction:column;background:var(--color-background);color:var(--color-ink);font-family:Inter;position:relative;overflow:hidden">{inner}</div>'

def preview(path, html):
    open(path,"w").write(f"<!doctype html><html><head><meta charset=utf-8><style>{TOKENS}</style></head><body>{html}</body></html>")
