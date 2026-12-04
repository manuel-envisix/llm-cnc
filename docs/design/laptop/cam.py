from common import *
mono="font-family:'JetBrains Mono'"
def rail_item(label, icon, active=False, tag=""):
    st="background:var(--color-ink);color:#FFFFFF;" if active else "color:var(--color-ink);"
    t=f'<span style="font-size:10px;font-weight:700;letter-spacing:0.04em;color:var(--color-teal-ink)">{tag}</span>' if tag else ""
    return f'<div style="width:64px;padding:6px 2px;border-radius:var(--radius-control);display:flex;flex-direction:column;align-items:center;gap:2px;{st}"><span style="font-size:16px;line-height:18px">{icon}</span><span style="font-size:12px;font-weight:500;text-align:center;line-height:14px">{label}</span>{t}</div>'
sep='<div style="width:40px;height:1px;background:var(--color-line);flex-shrink:0"></div>'
rail=f'''<div layer-name="Tool rail" style="display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 4px;width:76px;flex-shrink:0;background:var(--color-surface);border:1px solid var(--color-line);border-radius:var(--radius-panel)">
{rail_item("Select","↖",True)}{rail_item("Open","⤒")}{rail_item("Text","T")}{sep}{rail_item("Outline","◌")}{rail_item("Pocket","◼")}{rail_item("V-carve","∨")}{sep}{rail_item("Part","◎")}{rail_item("Cut-out","▢")}{rail_item("Drill","⊙",tag="CAM-05")}{rail_item("Skip","✕")}</div>'''
def ob(label, kind="out"):
    k={"out":"border:1px solid var(--color-line-strong);","teal":"background:var(--color-teal);color:var(--color-on-teal);"}[kind]
    return f'<div style="height:36px;padding:0 12px;display:flex;align-items:center;gap:6px;border-radius:var(--radius-control);font-size:14px;font-weight:600;white-space:nowrap;{k}">{label}</div>'
toolbar=f'''<div layer-name="Toolbar" style="display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--color-line);flex-shrink:0">
<div style="display:flex;align-items:baseline;gap:8px;padding:0 4px"><span style="{mono};font-size:14px;font-weight:500">Spielfiguren.dxf</span><span style="font-size:13px;color:var(--color-muted)">9 parts · 4 holes</span></div>
<div style="flex:1"></div>
<div style="display:flex;gap:2px;padding:2px;background:var(--color-sunken);border-radius:var(--radius-control)"><div style="padding:6px 10px;font-size:13px;font-weight:500;color:var(--color-muted)">Shapes</div><div style="padding:6px 10px;border-radius:6px;background:var(--color-surface);font-size:13px;font-weight:600;box-shadow:0 1px 2px rgba(14,26,28,0.08)">Toolpaths</div></div>
{ob("↶ Undo")}{ob("Create job","teal")}</div>'''
# canvas svg: stock 470x300; 3x3 grid shapes
shapes=""
pos=[(95,70),(235,70),(375,70),(95,155),(235,155),(375,155),(95,240),(235,240),(375,240)]
kinds="OXOXXXOXO"
for i,((x,y),k) in enumerate(zip(pos,kinds)):
    sel = i==0
    if k=="O":
        shapes+=f'<circle cx="{x}" cy="{y}" r="36" fill="#F3E2C4" stroke="#0E1A1C" stroke-width="1.6"/><circle cx="{x}" cy="{y}" r="14" fill="#E8C690" stroke="#0E1A1C" stroke-width="1.6"/>'
        shapes+=f'<circle cx="{x}" cy="{y}" r="39" fill="none" stroke="#00756E" stroke-width="1.4" stroke-dasharray="4 3"/><circle cx="{x}" cy="{y}" r="11" fill="none" stroke="#1D4ED8" stroke-width="1.4" stroke-dasharray="4 3"/>'
    else:
        d=f"M{x-30} {y-20} L{x-20} {y-30} L{x} {y-10} L{x+20} {y-30} L{x+30} {y-20} L{x+10} {y} L{x+30} {y+20} L{x+20} {y+30} L{x} {y+10} L{x-20} {y+30} L{x-30} {y+20} L{x-10} {y} Z"
        shapes+=f'<path d="{d}" fill="#F3E2C4" stroke="#0E1A1C" stroke-width="1.6" stroke-linejoin="round"/>'
        d2=f"M{x-34} {y-20} L{x-20} {y-34} L{x} {y-14} L{x+20} {y-34} L{x+34} {y-20} L{x+14} {y} L{x+34} {y+20} L{x+20} {y+34} L{x} {y+14} L{x-20} {y+34} L{x-34} {y+20} L{x-14} {y} Z"
        shapes+=f'<path d="{d2}" fill="none" stroke="#00756E" stroke-width="1.4" stroke-dasharray="4 3" stroke-linejoin="round"/>'
    if sel:
        shapes+=f'<circle cx="{x}" cy="{y}" r="46" fill="none" stroke="#00C2B8" stroke-width="3"/>'
        for (tx,ty) in [(x-5,y-44),(x-42,y+18),(x+32,y+18)]:
            shapes+=f'<rect x="{tx}" y="{ty}" width="10" height="10" rx="2" fill="#F59E0B" stroke="#0E1A1C" stroke-width="1"/>'
        shapes+=f'<circle cx="{x+39}" cy="{y}" r="4" fill="#0E1A1C"/><path d="M{x+39} {y+8} l-4 6 h8 z" fill="#0E1A1C"/>'
grid="".join(f'<path d="M{20+i*20} 20 V320" stroke="#E2D3B5" stroke-width="0.6"/>' for i in range(24))+"".join(f'<path d="M20 {20+i*20} H490" stroke="#E2D3B5" stroke-width="0.6"/>' for i in range(16))
svg=f'<svg layer-name="Drawing" width="520" height="340" viewBox="0 0 520 340" fill="none"><rect x="20" y="20" width="470" height="300" fill="#EBD5AE" stroke="#B9854A" stroke-width="1.5"/>{grid}{shapes}<circle cx="20" cy="320" r="5" fill="#C2410C"/><text x="30" y="314" font-family="JetBrains Mono" font-size="11" fill="#56656A">X0 Y0</text></svg>'
legend=f'''<div layer-name="Legend" style="position:absolute;top:10px;left:10px;display:flex;align-items:center;gap:12px;padding:6px 10px;background:var(--color-surface);border:1px solid var(--color-line);border-radius:var(--radius-control);font-size:12px;font-weight:500">
<span style="display:flex;align-items:center;gap:5px"><span style="width:14px;height:0;border-top:2px dashed #00756E"></span>Outside</span><span style="display:flex;align-items:center;gap:5px"><span style="width:14px;height:0;border-top:2px dashed #1D4ED8"></span>Hole</span><span style="display:flex;align-items:center;gap:5px"><span style="width:8px;height:8px;border-radius:2px;background:#F59E0B"></span>Tab</span><span style="display:flex;align-items:center;gap:5px"><span style="width:6px;height:6px;border-radius:9px;background:#0E1A1C"></span>Start</span></div>'''
stocklabel=f'<div style="position:absolute;top:10px;right:10px;padding:6px 10px;background:var(--color-surface);border:1px solid var(--color-line);border-radius:var(--radius-control);{mono};font-size:12px">240 × 150 × 9 · MDF · spoilboard</div>'
drawer=f'''<div layer-name="Objects drawer" style="display:flex;align-items:center;gap:10px;height:40px;padding:0 12px;border-top:1px solid var(--color-line);background:var(--color-surface);flex-shrink:0">
<span style="font-size:14px;font-weight:600">Objects · 9</span><span style="font-size:12px;color:var(--color-muted)">▴ open table</span><div style="flex:1"></div>
<span style="font-size:13px;color:var(--color-muted)">Order</span><span style="font-size:13px;font-weight:500">Engraving → holes → outside, per part</span><span style="font-size:12px;font-weight:700;color:var(--color-teal-ink)">CAM-02</span></div>'''
center=f'''<div layer-name="Canvas panel" style="flex:1;min-width:0;display:flex;flex-direction:column;background:var(--color-surface);border:1px solid var(--color-line);border-radius:var(--radius-panel);overflow:hidden">{toolbar}
<div layer-name="Canvas" style="position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;background:#F7F4EE">{svg}{legend}{stocklabel}
<div style="position:absolute;bottom:10px;left:10px;display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--color-surface);border:1px solid var(--color-line);border-radius:var(--radius-control);{mono};font-size:12px">⤢ 100 %</div></div>{drawer}</div>'''
def seg(items, active):
    return '<div style="display:flex;flex-wrap:wrap;gap:4px">'+"".join(f'<div style="height:32px;padding:0 10px;display:flex;align-items:center;border-radius:6px;font-size:13px;font-weight:{600 if i==active else 500};{"background:var(--color-ink);color:#FFFFFF" if i==active else "border:1px solid var(--color-line-strong)"}">{i}</div>' for i in items)+'</div>'
def field(label, val, unit="", w="flex:1"):
    u=f'<span style="font-size:12px;color:var(--color-muted)">{unit}</span>' if unit else ""
    return f'<div style="display:flex;flex-direction:column;gap:4px;{w};min-width:0"><span style="font-size:12px;color:var(--color-muted);white-space:nowrap">{label}</span><div style="height:36px;padding:0 10px;display:flex;align-items:center;justify-content:space-between;border:1px solid var(--color-line-strong);border-radius:var(--radius-control)"><span style="{mono};font-size:14px">{val}</span>{u}</div></div>'
def section(title, body, tag=""):
    t=f'<span style="font-size:11px;font-weight:700;color:var(--color-teal-ink)">{tag}</span>' if tag else ""
    return f'<div style="display:flex;flex-direction:column;gap:8px;padding:10px 14px;border-bottom:1px solid var(--color-line)"><div style="display:flex;justify-content:space-between;align-items:center"><span style="font-size:12px;font-weight:600;letter-spacing:0.06em;color:var(--color-muted)">{title}</span>{t}</div>{body}</div>'
props_body = section("MODE", seg(["Part","Holes as contour","Cut-out","Outline","Pocket","V-carve","Skip"],"Part")) + \
  section("CUT THROUGH", f'<div style="display:flex;gap:6px">{field("Tabs","3")}{field("Tab width","6","mm")}{field("Tab height","3","mm")}{field("Into board","0.5","mm")}</div>') + \
  section("CUTTING DATA · THIS JOB", f'<div style="display:flex;gap:6px">{field("Depth per pass","1.5","mm")}{field("Feed","800","mm/min")}</div><span style="font-size:12px;color:var(--color-muted)">From the MDF row of the tool. Plunge 200 · stepover 45 %</span>') + \
  section("START AND DIRECTION", f'<div style="display:flex;gap:6px;align-items:center"><span style="font-size:13px;flex:1">Start at the right, climb milling</span><div style="height:32px;padding:0 10px;display:flex;align-items:center;border:1px solid var(--color-line-strong);border-radius:6px;font-size:13px;font-weight:500">Pick</div></div>',"CAM-04")
tool=f'<div style="display:flex;align-items:center;gap:8px;padding:10px 14px"><span style="font-size:12px;font-weight:600;letter-spacing:0.06em;color:var(--color-muted)">TOOL</span><span style="font-size:14px;font-weight:600;flex:1">3 mm flat end mill</span><span style="padding:2px 8px;border-radius:999px;background:var(--color-mint);color:var(--color-teal-ink);font-size:12px;font-weight:700">installed</span></div>'
props=f'''<div layer-name="Properties" style="display:flex;flex-direction:column;width:330px;flex-shrink:0;background:var(--color-surface);border:1px solid var(--color-line);border-radius:var(--radius-panel);overflow:hidden">
<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-bottom:1px solid var(--color-line)"><span style="font-size:15px;font-weight:600">Shape 1 · O top left</span><span style="font-size:12px;color:var(--color-muted)">Ø 33 mm</span></div>{props_body}{tool}</div>'''
main=f'<div layer-name="Main" style="display:flex;gap:8px;padding:8px;flex:1;min-height:0">{rail}{center}{props}</div>'
html=page("11 · CAM – Laptop 1280×680", header("CAM","IDLE","not")+main+bar())
open("cam.html.frag","w").write(html); preview("cam.html",html)
