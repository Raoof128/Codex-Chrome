// This helper receives a single immutable request over stdin. Never put a URL
// in the script, process arguments or response. The first button is Cancel.
ObjC.import('AppKit');

function run() {
  const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const input = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding));
  const { id, destination } = JSON.parse(input);
  if (!/^[a-f0-9-]{36}$/.test(id) || (destination !== null &&
      (typeof destination !== 'string' || !/^https:\/\/[!-~]+$/.test(destination) ||
       destination.length > 2048))) return 'denied';
  const app = $.NSApplication.sharedApplication;
  const alert = $.NSAlert.alloc.init;
  alert.messageText = 'Allow Codex to open regular Chrome?';
  alert.informativeText = destination === null
    ? 'Start Chrome or bring its current window forward.'
    : 'Open this address in your regular Chrome profile. The website may use your existing sign-in.';
  if (destination !== null) {
    const view = $.NSScrollView.alloc.initWithFrame($.NSMakeRect(0, 0, 480, 150));
    view.hasVerticalScroller = true;
    const text = $.NSTextView.alloc.initWithFrame($.NSMakeRect(0, 0, 450, 150));
    text.editable = false;
    text.selectable = true;
    text.verticallyResizable = true;
    text.textContainer.widthTracksTextView = true;
    text.font = $.NSFont.userFixedPitchFontOfSize(13);
    text.string = destination;
    view.documentView = text;
    alert.accessoryView = view;
  }
  alert.addButtonWithTitle('Cancel');
  alert.addButtonWithTitle('Allow once');
  app.activateIgnoringOtherApps(true);
  return Number(alert.runModal) === 1001 ? id : 'denied';
}
