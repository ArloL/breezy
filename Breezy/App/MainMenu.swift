import AppKit
import BreezyKit
import Sparkle

/// The menu bar, built in code.
enum MainMenu {
  static func make() -> NSMenu {
    let main = MenuBar()
    let services = submenu("Services", [])
    let app = submenu("Breezy", [
      item("About Breezy", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
      updates(),
      .separator(),
      item("Your Name…", #selector(AppDelegate.yourName(_:))),
      item("New Space…", #selector(AppDelegate.newSpace(_:))),
      item("Join Space…", #selector(AppDelegate.joinSpace(_:))),
      item("Share Invite", #selector(AppDelegate.shareInvite(_:))),
      item("Rename Space…", #selector(AppDelegate.renameSpace(_:))),
      item("Leave Space…", #selector(AppDelegate.leaveSpace(_:))),
      .separator(),
      services,
      .separator(),
      item("Hide Breezy", #selector(NSApplication.hide(_:)), "h"),
      item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
      .separator(),
      item("Quit Breezy", #selector(NSApplication.terminate(_:)), "q"),
    ])
    NSApp.servicesMenu = services.submenu
    app.submenu?.delegate = SyncMenu.shared
    main.addItem(app)
    let file = submenu("File", [
      item("New Board", #selector(AppDelegate.newBoard(_:)), "n"),
      .separator(),
      item("Open Board in New Window", #selector(BoardWindowController.openInNewWindow(_:))),
      item("Rename Board", #selector(BoardWindowController.renameBoard(_:))),
      item(MoveMenu.title, nil),
      .separator(),
      item("Close", #selector(NSWindow.performClose(_:)), "w"),
    ])
    file.submenu?.delegate = MoveMenu.shared
    main.addItem(file)
    main.addItem(submenu("Edit", [
      item("Undo", Selector(("undo:")), "z"),
      item("Redo", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"),
      item("Copy", #selector(NSText.copy(_:)), "c"),
      item("Paste", #selector(NSText.paste(_:)), "v"),
      item("Delete", #selector(NSText.delete(_:))),
      item("Select All", #selector(NSResponder.selectAll(_:)), "a"),
      .separator(),
      submenu("Find", [
        finder("Find…", .showFindInterface, "f"),
        finder("Find Next", .nextMatch, "g"),
        finder("Find Previous", .previousMatch, "g", mods: [.command, .shift]),
        // disabled while a card or a lane's name is written: their editors get it, not the board's finder
        finder("Use Selection for Find", .setSearchString, "e", #selector(NSResponder.performTextFinderAction(_:))),
      ]),
    ] + textMenus()))
    main.addItem(submenu("View", [
      // its window's list; "Hide Boards" while that shows
      item("Show Boards", #selector(BoardWindowController.toggleBoards(_:)), "b", [.command, .shift]),
      .separator(),
      item("Zoom In", #selector(BoardWindowController.zoomIn(_:)), "+"),
      item("Zoom Out", #selector(BoardWindowController.zoomOut(_:)), "-"),
      item("Actual Size", #selector(BoardWindowController.actualSize(_:)), "0"),
      .separator(),
      item("Show Next New Card", #selector(BoardWindowController.showNextNew(_:))),
      .separator(),
      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ]))
    main.addItem(submenu("Board", [
      item("New Card", #selector(BoardWindowController.newCard(_:)), "n", [.command, .shift]),
      item("New Lane", #selector(BoardWindowController.newLane(_:)), "l", []),
      .separator(),
      // "Rename Lane" with a lane selected
      item("Edit Card", #selector(BoardWindowController.edit(_:)), "\r", []),
      item("Turn Over", #selector(BoardWindowController.turnOver(_:)), " ", []),
      submenu("Colour", colours.enumerated().map { colour($1, $0 + 1) }),
      submenu("Move Card", [
        move("Up", .up, NSUpArrowFunctionKey),
        move("Down", .down, NSDownArrowFunctionKey),
        move("Left", .left, NSLeftArrowFunctionKey),
        move("Right", .right, NSRightArrowFunctionKey),
      ]),
    ]))
    let window = submenu("Window", [
      item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Zoom", #selector(NSWindow.performZoom(_:))),
      .separator(),
      item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:))),
    ])
    main.addItem(window)
    NSApp.windowsMenu = window.submenu
    let help = submenu("Help", [item("That Looked Off", #selector(BoardWindowController.thatLookedOff(_:)), "l", [.command, .option])])
    main.addItem(help)
    NSApp.helpMenu = help.submenu
    return main
  }

  /// TextEdit's, with AppKit's actions, which only a text view takes: dim while nothing is written.
  private static func textMenus() -> [NSMenuItem] {
    [
      submenu("Spelling and Grammar", [
        item("Show Spelling and Grammar", #selector(NSText.showGuessPanel(_:)), ":"),
        item("Check Document Now", #selector(NSText.checkSpelling(_:)), ";"),
        .separator(),
        item("Check Spelling While Typing", #selector(NSTextView.toggleContinuousSpellChecking(_:))),
        item("Check Grammar With Spelling", #selector(NSTextView.toggleGrammarChecking(_:))),
        item("Correct Spelling Automatically", #selector(NSTextView.toggleAutomaticSpellingCorrection(_:))),
      ]),
      submenu("Substitutions", [
        item("Show Substitutions", #selector(NSTextView.orderFrontSubstitutionsPanel(_:))),
        .separator(),
        item("Smart Copy/Paste", #selector(NSTextView.toggleSmartInsertDelete(_:))),
        item("Smart Quotes", #selector(NSTextView.toggleAutomaticQuoteSubstitution(_:))),
        item("Smart Dashes", #selector(NSTextView.toggleAutomaticDashSubstitution(_:))),
        item("Smart Links", #selector(NSTextView.toggleAutomaticLinkDetection(_:))),
        item("Data Detectors", #selector(NSTextView.toggleAutomaticDataDetection(_:))),
        item("Text Replacement", #selector(NSTextView.toggleAutomaticTextReplacement(_:))),
      ]),
      submenu("Transformations", [
        item("Make Upper Case", #selector(NSResponder.uppercaseWord(_:))),
        item("Make Lower Case", #selector(NSResponder.lowercaseWord(_:))),
        item("Capitalize", #selector(NSResponder.capitalizeWord(_:))),
      ]),
      submenu("Speech", [
        item("Start Speaking", #selector(NSTextView.startSpeaking(_:))),
        item("Stop Speaking", #selector(NSTextView.stopSpeaking(_:))),
      ]),
    ]
  }

  private static func updates() -> NSMenuItem {
    let i = item("Check for Updates…", #selector(SPUStandardUpdaterController.checkForUpdates(_:)))
    i.target = Updates.controller
    i.isHidden = !Updates.enabled
    return i
  }

  private static func item(_ title: String, _ action: Selector?, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
    let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
    i.keyEquivalentModifierMask = mods
    return i
  }

  /// The names of colours 1 to 5.
  static let colours = ["Yellow", "Pink", "Blue", "Green", "Grey"]

  private static func colour(_ title: String, _ n: Int) -> NSMenuItem {
    let i = item(title, #selector(BoardWindowController.colour(_:)))
    i.tag = n
    return i
  }

  /// ⌃⌘ and an arrow, as Notes moves a line of a list; ⌘ and one belongs to text.
  private static func move(_ title: String, _ way: Way, _ key: Int) -> NSMenuItem {
    let i = item(title, #selector(BoardWindowController.moveCard(_:)), String(UnicodeScalar(key)!), [.command, .control])
    i.tag = way.rawValue
    return i
  }

  private static func finder(_ title: String, _ action: NSTextFinder.Action, _ key: String,
                             _ selector: Selector = #selector(BoardWindowController.findOnBoard(_:)),
                             mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
    let i = item(title, selector, key, mods)
    i.tag = action.rawValue
    return i
  }

  private static func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
    let top = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    let m = NSMenu(title: title)
    items.forEach(m.addItem)
    top.submenu = m
    return top
  }
}

/// The Board menu names the board's keys, L, ↩ and Space, but the board itself takes them. AppKit gives the menu what
/// nobody else in the window took, as when a card was taken from under its writer, who types on into nothing.
final class MenuBar: NSMenu {
  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    // the arrows and function keys, which someone may have given an item in System Settings, have .function
    if event.modifierFlags.isDisjoint(with: [.command, .control, .option, .function]) { return false }
    return super.performKeyEquivalent(with: event)
  }
}
