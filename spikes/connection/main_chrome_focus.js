// This is a fixed macOS JXA entry point. It calls AppKit and Quartz locally;
// it never instantiates an application scripting object or sends a Chrome event.
ObjC.import('AppKit');
ObjC.import('CoreGraphics');

function run(args) {
  const [mode, pidText, lock, target, inode, bundle, executable] = args;
  const pid = Number(pidText);
  if (!['focus', 'inspect'].includes(mode) || !Number.isInteger(pid) || pid <= 1 || !target.endsWith('-' + pid)) return 'unconfirmed';
  const files = $.NSFileManager.defaultManager;
  function lockMatches() {
    const link = ObjC.unwrap(files.destinationOfSymbolicLinkAtPathError(lock, null));
    const attrs = files.attributesOfItemAtPathError(lock, null);
    return link === target && attrs && String(ObjC.unwrap(attrs.objectForKey('NSFileSystemFileNumber'))) === inode;
  }
  const processApp = () => $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
  const app = processApp();
  function stillBound() {
    return lockMatches() && app && !app.terminated && app.processIdentifier === pid &&
      ObjC.unwrap(app.bundleIdentifier) === 'com.google.Chrome' &&
      ObjC.unwrap(app.bundleURL.path) === bundle && ObjC.unwrap(app.executableURL.path) === executable &&
      processApp().isEqual(app);
  }
  function normalWindow() {
    // Quartz omits private window titles without Screen Recording. Only inspect
    // owner, layer, alpha and geometry, which are available without that access.
    const raw = $.CGWindowListCopyWindowInfo(17, 0); // on-screen, excluding desktop elements
    if (!raw) return 'unavailable';
    const windows = ObjC.castRefToObject(raw);
    if (!windows.count) return 'unavailable';
    for (let i = 0; i < windows.count; i++) {
      const info = windows.objectAtIndex(i);
      if (Number(ObjC.unwrap(info.objectForKey('kCGWindowOwnerPID'))) !== pid) continue;
      const number = key => Number(ObjC.unwrap(info.objectForKey(key)));
      if (number('kCGWindowLayer') !== 0 || number('kCGWindowAlpha') <= 0) continue;
      const bounds = info.objectForKey('kCGWindowBounds');
      if (Number(ObjC.unwrap(bounds.objectForKey('Width'))) > 1 &&
          Number(ObjC.unwrap(bounds.objectForKey('Height'))) > 1) return 'visible';
    }
    return 'none';
  }
  try {
    if (!stillBound()) return 'unconfirmed';
    if (mode === 'inspect') return 'matched';
    const front = () => $.NSWorkspace.sharedWorkspace.frontmostApplication.isEqual(app);
    if (!front() && !app.activateWithOptions(2)) return 'unconfirmed';
    const until = Date.now() + 1400;
    do {
      // NSRunningApplication updates activation state on native run-loop turns.
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.06));
      if (!stillBound()) return 'unconfirmed';
      if (front() && normalWindow() === 'visible') return 'focused';
    } while (Date.now() < until);
    return front() && stillBound() && normalWindow() === 'none' ? 'no_window' : 'unconfirmed';
  } catch (_) { return 'unconfirmed'; }
}
