// Starts Estlcam's CAM program under Mono. Two gaps of Mono are bridged here:
// - Mono's Visual Basic runtime does not raise the Startup event, so the launcher calls Estlcam's
//   startup handler itself, then runs the app.
// - After a dialog closes, the main window stays disabled under Mono and gets no mouse input.
//   A timer enables it again whenever no other window of Estlcam is open.
using System;
using System.Collections.ObjectModel;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.VisualBasic.ApplicationServices;

class Launch {
  [STAThread]
  static void Main(string[] args) {
    var asm = Assembly.LoadFrom(Environment.GetEnvironmentVariable("ESTLCAM_EXE"));
    var flags = BindingFlags.Static | BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public;
    var app = asm.GetType("Estlcam.My.MyProject").GetProperty("Application", flags).GetValue(null);
    app.GetType().GetMethod("MyApplication_Startup", flags)
      .Invoke(app, new object[] { app, new StartupEventArgs(new ReadOnlyCollection<string>(args)) });
    var timer = new Timer { Interval = 250 };
    timer.Tick += (s, e) => {
      Form main = null;
      var dialogs = 0;
      foreach (Form f in Application.OpenForms) {
        if (f.GetType().Name == "mw") main = f;
        else if (f.Visible && f.Modal) dialogs++;
      }
      if (main != null && !main.Enabled && dialogs == 0) main.Enabled = true;
    };
    timer.Start();
    ((WindowsFormsApplicationBase)app).Run(args);
  }
}
