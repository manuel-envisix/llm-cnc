/**
 * Emergency page (ADR-0011): a plain HTML page served by the machine server itself. If the
 * workspace app does not start or crashes during a job, the operator can still read the machine
 * state and use Feed hold, Software stop and Reset. It calls the same action endpoint as the
 * workspace, as the local operator, and uses no framework code.
 */
export const EMERGENCY_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Envisix CNC · Emergency controls</title>
<style>
  body { margin: 0; font: 16px/1.4 Inter, system-ui, sans-serif; background: #f5f7f8; color: #0e1a1c; }
  main { max-width: 560px; margin: 0 auto; padding: 24px 16px; display: grid; gap: 16px; }
  h1 { font-size: 20px; margin: 0; }
  .state { padding: 16px; background: #fff; border: 1px solid #e2e7e9; border-radius: 12px; }
  .state strong { font: 700 28px/1.2 "JetBrains Mono", ui-monospace, monospace; }
  .row { display: flex; gap: 12px; flex-wrap: wrap; }
  button { height: 56px; padding: 0 20px; border-radius: 8px; border: 1px solid #0e1a1c; background: #fff;
    font: 600 16px Inter, system-ui, sans-serif; color: #0e1a1c; cursor: pointer; }
  button.hold { background: #f59e0b; border-color: #f59e0b; }
  button.stop { background: #c23b3b; border-color: #c23b3b; color: #fff; }
  button:focus-visible { outline: 3px solid #00756e; outline-offset: 2px; }
  p { margin: 0; color: #56656a; font-size: 14px; }
  #message { min-height: 1.4em; color: #0e1a1c; }
  a { color: #00756e; }
</style>
</head>
<body>
<main>
  <h1>Emergency controls</h1>
  <p>Use this page only if the workspace does not respond. It talks to the machine server directly.</p>
  <section class="state" aria-live="polite">
    <p>Machine state</p>
    <strong id="state">…</strong>
    <p id="detail"></p>
  </section>
  <div class="row">
    <button class="hold" id="feed_hold">Feed hold</button>
    <button id="resume">Resume</button>
    <button class="stop" id="software_stop">Software stop</button>
    <button id="soft_reset">Reset</button>
  </div>
  <p id="message" role="status"></p>
  <p>This page is not an emergency stop. The physical emergency stop of the machine is hardware only.</p>
  <p><a href="/">Back to the workspace</a></p>
</main>
<script>
  const message = document.getElementById('message');
  async function call(name) {
    const res = await fetch('/api/actions/' + name, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
    });
    const body = await res.json().catch(() => ({}));
    message.textContent = res.ok ? name.replace('_', ' ') + ' sent.' : (body.message || 'Request failed.');
    refresh();
  }
  for (const name of ['feed_hold', 'resume', 'software_stop', 'soft_reset']) {
    document.getElementById(name).addEventListener('click', () => call(name));
  }
  async function refresh() {
    try {
      const res = await fetch('/api/actions/get_machine_status', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      });
      const s = await res.json();
      document.getElementById('state').textContent = s.state ?? 'UNKNOWN';
      document.getElementById('detail').textContent =
        s.alarm ? 'Alarm ' + s.alarm.code + ': ' + s.alarm.message : '';
    } catch {
      document.getElementById('state').textContent = 'NO ANSWER';
    }
  }
  refresh();
  setInterval(refresh, 1000);
</script>
</body>
</html>
`;
