/* Stand-ins that do nothing for the few Windows calls Estlcam makes: window placement, keys, joystick. */
#include <string.h>
short GetAsyncKeyState(int k) { return 0; }
int joyGetPosEx(int id, void *p) { return 167; /* no joystick */ }
void keybd_event(unsigned char a, unsigned char b, int c, int d) {}
int GetWindowRect(void *h, int *r) { memset(r, 0, 16); return 1; }
int SetForegroundWindow(void *h) { return 1; }
int ShowWindow(void *h, int n) { return 1; }
int SetThreadExecutionState(int f) { return f; }
int SetWindowPos(void *a, void *b, int x, int y, int cx, int cy, int f) { return 1; }
int GetLastInputInfo(int *info) { if (info) info[1] = 0; return 1; }
void NtSetTimerResolution(unsigned a, int b, unsigned *c) { if (c) *c = a; }
