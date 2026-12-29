import XCTest

final class BreezyUITests: XCTestCase {
  var app: XCUIApplication!

  override func setUp() { continueAfterFailure = false }
  override func tearDown() { app?.terminate() }

  /// Launches the app on a board written from `json` into a temporary file, with a store in a
  /// temporary folder, and `arguments`; returns the board file and the store's file.
  @discardableResult
  func open(_ json: String, _ arguments: [String] = []) -> (board: URL, store: URL) {
    let tmp = FileManager.default.temporaryDirectory
    let url = tmp.appendingPathComponent(UUID().uuidString + ".breezy")
    let store = tmp.appendingPathComponent(UUID().uuidString)
    try! json.write(to: url, atomically: true, encoding: .utf8)
    // a self-test starts once launch() is done, or it can end and quit first, and launch() fails
    let go = tmp.appendingPathComponent(UUID().uuidString + ".go")
    app = XCUIApplication()
    // what a test types stays as it typed it
    app.launchArguments = ["-ApplePersistenceIgnoreState", "YES", "-NSAutomaticSpellingCorrectionEnabled", "NO", "-BreezyBoard", url.path, "-BreezyStore", store.path,
                           "-BreezySelfTestGo", go.path] + arguments
    app.launch()
    XCTAssertTrue(app.windows.firstMatch.waitForExistence(timeout: 5))
    FileManager.default.createFile(atPath: go.path, contents: nil)
    return (url, store.appendingPathComponent("Spaces/local.json"))
  }

  func testOpensABoard() {
    let url = open(#"{"format": 1, "cards": [], "lanes": []}"#).board
    XCTAssertTrue(app.windows.firstMatch.title.hasPrefix(url.deletingPathExtension().lastPathComponent))
  }

  /// The app's own check of a start or a Dock click with no window; a real quit here would leave its windows to the app
  /// installed on a developer's Mac.
  func testAWindowComesWithTheBoardShownLastOrWithNone() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(empty, ["-BreezySelfTest", "boards-back", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS boards-back")
  }

  /// The app's own check of ⌘Z after a rename in the list.
  func testUndoTakesBackABoardsName() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "rename-undo", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS rename-undo")
  }

  /// The app's own check of the ring around what is selected, by which window has the keys.
  func testASelectionIsGreyInAnInactiveWindow() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [{"id": "l", "x": 0, "y": 240, "w": 288, "h": 240, "title": "Doing"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Milk", "color": 1}, {"id": "b", "x": 480, "y": 0, "w": 240, "text": "Bread", "color": 2}]}
    """#, ["-BreezySelfTest", "inactive-ring", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS inactive-ring")
  }

  /// The app's own check of marking and correcting misspellings, by the Mac's setting until chosen in Breezy.
  func testMisspellingsAreMarkedAsChosen() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "spelling", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS spelling")
  }

  /// The app's own check of Edit's menus of text commands, and that what is ticked in them lasts.
  func testEditHasTheTextCommands() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "text-menus", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS text-menus")
  }

  /// The app's own check that Return confirms what was chosen, and that ⌫ does not.
  func testReturnConfirmsADeletedBoard() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "delete-return", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS delete-return")
  }

  func testDraggingACardIntoALaneStacksIt() {
    open(#"""
    {"format": 1,
     "lanes": [{"id": "l", "x": 0, "y": 0, "w": 480, "h": 720, "title": "Doing"}],
     "cards": [{"id": "a", "x": 720, "y": 0, "w": 240, "text": "Move me", "color": 1}]}
    """#)
    let lane = app.groups.matching(identifier: "lane").firstMatch
    let card = app.groups.matching(identifier: "card").firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 2))
    let scale = lane.frame.width / 480
    card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
      .click(forDuration: 0.2, thenDragTo: lane.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.6)))
    XCTAssertEqual(card.frame.minY, lane.frame.minY + 72 * scale, accuracy: 2)
    XCTAssertTrue(lane.frame.contains(CGPoint(x: card.frame.midX, y: card.frame.midY)))
  }

  /// The app's own check of a card let go over others, read from its layers frame by frame, which no screenshot is quick
  /// enough for.
  func testACardLetGoStaysOverTheOthersUntilItRests() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1,
     "lanes": [{"id": "l", "x": 0, "y": 0, "w": 288, "h": 720, "title": "To do"}, {"id": "m", "x": 336, "y": 0, "w": 288, "h": 720, "title": "Doing"}],
     "cards": [{"id": "a", "x": 24, "y": 72, "w": 240, "text": "Let go", "color": 1},
               {"id": "b", "x": 24, "y": 144, "w": 240, "text": "Below", "color": 2},
               {"id": "c", "x": 24, "y": 216, "w": 240, "text": "Further below", "color": 3},
               {"id": "e", "x": 360, "y": 72, "w": 240, "text": "Beside\n\n\n\n", "color": 4}]}
    """#, ["-BreezySelfTest", "drop-on-top", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS drop-on-top")
  }

  /// The app's own check of the view gliding after a lane that moved clear out of sight.
  func testTheViewFollowsALaneThatMovedClearOutOfSight() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1,
     "lanes": [{"id": "m", "x": 0, "y": 0, "w": 288, "h": 480, "title": "Stays"}, {"id": "l", "x": 336, "y": 0, "w": 288, "h": 480, "title": "Dropped"}],
     "cards": [{"id": "a", "x": 360, "y": 72, "w": 240, "text": "Comes along", "color": 1}]}
    """#, ["-BreezySelfTest", "drop-follow", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS drop-follow")
  }

  /// The app's own check of the press that ends an edit, whose merge no other device here could time.
  func testThePressThatEndsAnEditTakesTheCardDrawnThere() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1,
     "lanes": [{"id": "l", "x": 0, "y": 0, "w": 288, "h": 720, "title": "To do"}],
     "cards": [{"id": "a", "x": 24, "y": 72, "w": 240, "text": "Above", "color": 1},
               {"id": "b", "x": 24, "y": 144, "w": 240, "text": "Pressed", "color": 2},
               {"id": "e", "x": 720, "y": 0, "w": 240, "text": "Edited", "color": 3}]}
    """#, ["-BreezySelfTest", "press-ends-edit", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS press-ends-edit")
  }

  /// The app's own check of a new lane's name (#553), with a lane over the whole window, so that the new one goes out of
  /// its sight.
  func testANewLaneIsNamedByWhatIsTypedAtOnce() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [{"id": "l", "x": 0, "y": 0, "w": 2400, "h": 1800, "title": "Full"}], "cards": []}"#,
         ["-BreezySelfTest", "new-lane", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS new-lane")
  }

  /// The app's own check of typing on a selected card, and that the Board menu's keys take nothing from what is written.
  func testTypingOnASelectedCardOpensIt() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [{"id": "l", "x": 0, "y": 240, "w": 288, "h": 240, "title": "Doing"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Milk", "notes": "Back", "color": 1},
               {"id": "b", "x": 480, "y": 0, "w": 240, "text": "Bread", "color": 2}]}
    """#, ["-BreezySelfTest", "type-on-card", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS type-on-card")
  }

  /// The app's own check of what a click on a link opens, which must open no page.
  func testTheBoardByKeyboard() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [{"id": "l", "x": 0, "y": 0, "w": 288, "h": 480, "title": "To do"}, {"id": "m", "x": 312, "y": 0, "w": 288, "h": 480, "title": "Done"}],
     "cards": [{"id": "a", "x": 24, "y": 72, "w": 240, "text": "Milk", "color": 1}, {"id": "b", "x": 24, "y": 144, "w": 240, "text": "Bread", "color": 2},
               {"id": "far", "x": 2400, "y": 72, "w": 240, "text": "Far", "color": 3}]}
    """#, ["-BreezySelfTest", "board-keys", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS board-keys")
  }

  /// The app's own check of ⌘V in the list of boards, on a clipboard of its own.
  func testACardCutIsPastedOnTheBoardChosenInTheList() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "paste-from-list", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS paste-from-list")
  }

  func testACardCutGoesWhereOneClickedSince() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [{"id": "l", "x": 0, "y": 0, "w": 288, "h": 720, "title": "L"}, {"id": "m", "x": 408, "y": 0, "w": 288, "h": 720, "title": "M"}], "cards": [{"id": "a", "x": 24, "y": 72, "w": 240, "text": "Mine", "color": 1}, {"id": "p", "x": 432, "y": 72, "w": 240, "text": "There", "color": 1}]}"#,
         ["-BreezySelfTest", "cut-goes", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS cut-goes")
  }

  func testTheMenusHaveABoardsCommands() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "board-menus", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS board-menus")
  }

  func testCardsLanesAndTheBoardHaveMenus() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [{"id": "l", "x": 0, "y": 240, "w": 288, "h": 480, "title": "Doing"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Milk", "color": 1}, {"id": "b", "x": 480, "y": 0, "w": 240, "text": "Bread", "color": 2}]}
    """#, ["-BreezySelfTest", "context-menu", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS context-menu")
  }

  func testAClickOpensTheLinkDrawnThere() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [{"id": "l", "x": 0, "y": 240, "w": 288, "h": 240, "title": "Lane"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Title\nSee https://example.org/a now", "notes": "https://example.org/b", "color": 1}, {"id": "b", "x": 480, "y": 240, "w": 240, "text": "b", "color": 1}, {"id": "c", "x": 480, "y": 0, "w": 240, "text": "https://example.org/address_over_two_lines\nEnd", "color": 1}]}
    """#, ["-BreezySelfTest", "links", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS links")
  }

  /// The app's own check of where the notes are written under a title that wraps (#644).
  func testNotesAreWrittenBelowTheWholeTitle() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [],
     "cards": [{"id": "one", "x": 0, "y": 0, "w": 240, "text": "Shelf", "notes": "Plugs 8 mm\n60 mm screws", "color": 1},
               {"id": "two", "x": 288, "y": 0, "w": 240, "text": "Shelf in the hall: buy longer screws, the wall behind the plaster is brick", "notes": "Plugs 8 mm\n60 mm screws", "color": 2},
               {"id": "four", "x": 576, "y": 0, "w": 240, "text": "Quote from the roofer: 2.340 €, valid until 31 Jan. He wants half in advance; ask Tom whether that is usual, and whether the gutter is in it or extra, and who takes the old tiles away once all is done\nCall him", "notes": "Herr Dachs 0171 555 88 99, best after five in the afternoon or on a Saturday\nhttps://example.org", "color": 3}]}
    """#, ["-BreezySelfTest", "notes-below-title", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS notes-below-title")
  }

  /// The app's own check of a board closed and opened again.
  func testABoardOpensWhereItWasLeft() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Here", "color": 1}]}"#,
         ["-BreezySelfTest", "reopens", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS reopens")
  }

  /// The app's own check of one window showing one board after another.
  func testAWindowShowsAnotherBoardInPlace() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [{"id": "l", "x": 960, "y": 0, "w": 288, "h": 480, "title": "Doing"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Needle", "color": 1},
               {"id": "b", "x": 480, "y": 0, "w": 240, "text": "Beside", "color": 2}]}
    """#, ["-BreezySelfTest", "board-swap", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 60))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS board-swap")
  }

  /// The app's own check of one board in two windows.
  func testABoardShowsInTwoWindows() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [{"id": "l", "x": 960, "y": 0, "w": 288, "h": 480, "title": "Doing"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Needle", "color": 1},
               {"id": "b", "x": 480, "y": 0, "w": 240, "text": "Beside", "color": 2}]}
    """#, ["-BreezySelfTest", "two-windows", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 60))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS two-windows")
  }

  /// The app's own check of the list opening a board in several windows, and of them coming back.
  func testTheListOpensABoardInAnotherWindow() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "list-windows", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 60))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS list-windows")
  }

  /// The app's own check of what someone else added while the app was closed.
  func testCardsAddedMeanwhileAreMarkedAndLedTo() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "new-cards", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 60))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS new-cards")
  }

  func testAMenuCommandLeadsToTheNextNewCard() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#,
         ["-BreezySelfTest", "next-new", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 60))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS next-new")
  }

  /// The app's own check of a first sync that ends after its person has touched the board, or before.
  func testAFirstSyncMovesNoViewItsPersonTouched() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(empty, ["-BreezySelfTest", "first-sync", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS first-sync")
  }

  private var empty: String { #"{"format": 1, "cards": [], "lanes": []}"# }

  func testADoubleClickInTheListOpensTheBoardWithoutRenamingIt() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(empty, ["-BreezySelfTest", "boards-rename", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS boards-rename")
  }

  func testARenameInTheListOutlastsWhatOthersChange() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(empty, ["-BreezySelfTest", "boards-rename-stays", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS boards-rename-stays")
  }

  func testTheListShowsBoardsInItsWindow() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Mine", "color": 1}]}"#, ["-BreezySelfTest", "board-list", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS board-list")
  }

  func testTheSpaceDialogsKeepWhatWasTyped() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(empty, ["-BreezySelfTest", "space-dialogs", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS space-dialogs")
  }

  func testFindMarksALaneTitleWhereItIsDrawn() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [{"id": "l", "x": 0, "y": 0, "w": 480, "h": 240, "title": "Straße Dachboden"}], "cards": []}"#, ["-BreezySelfTest", "find-lane-title", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS find-lane-title")
  }

  func testALaneOfAnotherWidthDrawsItsLineAgain() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [{"id": "l", "x": 0, "y": 0, "w": 336, "h": 240, "title": "Keller"}], "cards": []}"#, ["-BreezySelfTest", "lane-line", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS lane-line")
  }

  func testUndoGoesToWhatItChangesOutOfSight() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "far", "x": 4800, "y": 2400, "w": 240, "text": "Far away", "color": 1}]}"#, ["-BreezySelfTest", "undo-follow", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS undo-follow")
  }

  func testAnEndedEditsSheetWaitsForItsWindow() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(empty, ["-BreezySelfTest", "edit-ended-behind", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS edit-ended-behind")
  }

  /// The app's own check of ⌘0, ⌘+ and ⌘−, which watches the view all through each zoom.
  func testAZoomKeyHoldsTheSelectedCardStill() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Front", "notes": "Back", "color": 1},
               {"id": "b", "x": 480, "y": 0, "w": 240, "text": "Other", "color": 2}]}
    """#, ["-BreezySelfTest", "zoom-keys", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS zoom-keys")
  }

  func testCreateTypeAndUndoACard() {
    open(empty)
    app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).doubleClick()
    app.typeText("Hello")
    app.typeKey(.escape, modifierFlags: [])
    let card = app.groups.matching(identifier: "card").firstMatch
    XCTAssertTrue(card.waitForExistence(timeout: 2))
    XCTAssertEqual(card.label, "Hello")
    app.typeKey("z", modifierFlags: .command)
    XCTAssertEqual(app.groups.matching(identifier: "card").count, 0)
  }

  func testClosingWhileEditingKeepsText() throws {
    let store = open(empty).store
    app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).doubleClick()
    app.typeText("Kept")
    app.typeKey("w", modifierFlags: .command)
    XCTAssertTrue(app.windows.firstMatch.waitForNonExistence(timeout: 5))
    let deadline = Date().addingTimeInterval(5)
    var text = ""
    while Date() < deadline {
      text = (try? String(contentsOf: store, encoding: .utf8)) ?? ""
      if text.contains(#""text":"Kept""#) { break }
      Thread.sleep(forTimeInterval: 0.2)
    }
    XCTAssertTrue(text.contains(#""text":"Kept""#))
  }

  func testFindTurnsACardToAMatchOnItsBack() {
    open(#"""
    {"format": 1, "lanes": [],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Front", "notes": "a needle here", "color": 1}]}
    """#)
    app.typeKey("f", modifierFlags: .command)
    app.typeText("needle")
    app.typeKey(.return, modifierFlags: [])
    let card = app.groups.matching(identifier: "card").firstMatch
    expectation(for: NSPredicate(format: "value == 'back'"), evaluatedWith: card)
    waitForExpectations(timeout: 3)
  }

  /// The app's own check of the board's edge, which reads what its views hold: the scroll view's document is the board,
  /// the cards and lanes and a margin of the view's longer side at the least zoom; its edge shows only while a trackpad
  /// pulls past it; grown at the left and top by a card, and shrunk back, nothing on screen moves.
  func testTheBoardIsBoundedAndHoldsStillAsItGrows() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1,
     "lanes": [{"id": "l", "x": 480, "y": 0, "w": 288, "h": 720, "title": "Doing"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Near", "color": 1}]}
    """#, ["-BreezySelfTest", "bounded-board", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 90))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS bounded-board")
  }

  /// The app's own find check: Return pressed in the typing's turn finds the typed text, not the one the field opened on
  /// (#355), which a typed Return here, a frame or more after its text, does not show.
  func testFindSearchesTheShownTextOnAnEarlyReturn() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1,
     "lanes": [{"id": "l", "x": 480, "y": 0, "w": 480, "h": 720, "title": "Needles"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Front", "notes": "a needle here", "color": 1},
               {"id": "b", "x": 0, "y": 96, "w": 240, "text": "Plain", "color": 2}]}
    """#, ["-BreezySelfTest", "find-back", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS find-back")
  }

  /// The app's own check that the board has the keyboard once Find closes (#651).
  func testTheBoardHasTheKeyboardOnceFindCloses() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Front", "notes": "a needle here", "color": 1},
               {"id": "b", "x": 0, "y": 96, "w": 240, "text": "Plain", "color": 2}]}
    """#, ["-BreezySelfTest", "find-keys", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS find-keys")
  }

  /// The app's own check that the board goes back to where it was after writing (R9).
  func testTheBoardGoesBackAfterWriting() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [], "cards": [{"id": "top", "x": 0, "y": 960, "w": 240, "text": "Top", "color": 1},
                                         {"id": "low", "x": 0, "y": 1200, "w": 240, "text": "Low", "color": 2}]}
    """#, ["-BreezySelfTest", "way-back", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS way-back")
  }

  /// The app's own check that Return in Find stays there after a rename in the list.
  func testReturnInFindStaysThereAfterARename() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "A needle", "color": 1}]}"#,
         ["-BreezySelfTest", "find-renamed", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS find-renamed")
  }

  /// The app's own check that Esc selects what Find shows, and Done nothing.
  func testEscInFindSelectsWhatItShows() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [{"id": "l", "x": 288, "y": 0, "w": 264, "h": 240, "title": "Shelf"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Front", "notes": "a needle here", "color": 1},
               {"id": "b", "x": 0, "y": 96, "w": 240, "text": "Plain", "color": 2},
               {"id": "c", "x": 0, "y": 192, "w": 240, "text": "Another needle", "color": 3},
               {"id": "e", "x": 0, "y": 288, "w": 240, "text": "Last needle", "color": 1}]}
    """#, ["-BreezySelfTest", "find-esc", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 60))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS find-esc")
  }

  /// The app's own check that ⌘Z in the Find field takes back its typing, never the board's steps (#709).
  func testUndoInFindLeavesTheBoard() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [{"id": "l", "x": 0, "y": 0, "w": 2400, "h": 1800, "title": "Full"}], "cards": []}"#,
         ["-BreezySelfTest", "find-undo", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 45))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS find-undo")
  }

  /// The app's own check that a board's window closes after Find (#657), which crashed the app a turn or more later.
  func testAWindowClosesAfterFind() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"""
    {"format": 1, "lanes": [],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Front", "notes": "a needle here", "color": 1}]}
    """#, ["-BreezySelfTest", "find-closed", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 60))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS find-closed")
  }

  /// The app's own check that a hit in a lane or card longer than the window is in view.
  func testFindingShowsTheHitInWhatIsLongerThanTheWindow() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    func rows(_ hit: String) -> String { (0..<200).map { $0 == 120 ? hit : "row \($0)" }.joined(separator: "\\n") }
    open("""
    {"format": 1,
     "lanes": [{"id": "t", "x": 480, "y": 0, "w": 288, "h": 4800, "title": "Tallname"}, {"id": "w", "x": 1200, "y": 0, "w": 4800, "h": 480, "title": "Widename"}],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "\(rows("front needle"))", "notes": "\(rows("back needle"))", "color": 1}]}
    """, ["-BreezySelfTest", "find-long", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS find-long")
  }

  /// The app's own check of the sign for a server out of reach (F21), against a server of its own.
  func testABoardShowsThatItsServerIsOutOfReach() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(empty, ["-BreezySelfTest", "offline", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS offline")
  }

  /// The app's own check of the others' badges in the toolbar (#591), as drawn, which nobody else has to be here for.
  func testTheOthersBadgesAreWholeCirclesAndGoWithThem() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(empty, ["-BreezySelfTest", "people", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS people")
  }

  /// The app's own check of the name at another's pointer and of what opening a card sends, with nobody else here.
  func testTheNameAtAWritersPointerIsHidden() throws {
    let out = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".txt")
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Card", "color": 1}]}"#,
         ["-BreezySelfTest", "pointer-name", "-BreezySelfTestOut", out.path])
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 30))
    XCTAssertEqual(try String(contentsOf: out, encoding: .utf8), "PASS pointer-name")
  }

  /// The knobs are AppKit's own over the board, so dragging one and clicking a track scroll over that
  /// board: the knob dragged to the right end shows the board's right edge, and a click in the track left of it pages back.
  func testTheScrollersScrollTheBoard() {
    open(#"""
    {"format": 1, "lanes": [],
     "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Left", "color": 1},
               {"id": "b", "x": 2400, "y": 0, "w": 240, "text": "Right", "color": 2}]}
    """#, ["-AppleShowScrollBars", "Always"])
    XCTAssertTrue(app.scrollBars.firstMatch.waitForExistence(timeout: 2))
    let bar = app.scrollBars.allElementsBoundByIndex.first { $0.frame.width > $0.frame.height }!
    func value() -> Double { (bar.value as? NSNumber)?.doubleValue ?? Double(bar.value as? String ?? "") ?? -1 }
    let right = app.groups.matching(identifier: "card").matching(NSPredicate(format: "label == 'Right'")).firstMatch
    let before = right.frame.minX
    // the track's point at the knob's value is on the knob, however long the knob
    bar.coordinate(withNormalizedOffset: CGVector(dx: value(), dy: 0.5))
      .click(forDuration: 0.1, thenDragTo: bar.coordinate(withNormalizedOffset: CGVector(dx: 1.2, dy: 0.5)))
    let dragged = right.frame.minX
    XCTAssertLessThan(dragged, before - 100, "the knob dragged right moved the card from \(before) to \(dragged)")
    XCTAssertEqual(value(), 1, accuracy: 0.02)
    bar.coordinate(withNormalizedOffset: CGVector(dx: 0.02, dy: 0.5)).click()
    XCTAssertGreaterThan(right.frame.minX, dragged + 100, "a click in the track left of the knob left the card at \(right.frame.minX)")
  }
}
