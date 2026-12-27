import AppKit
import XCTest

/// Rows of docs/platform-expectations.md a Mac's own events answer: XCUITest types, clicks and drags as the system does,
/// and the pasteboard is the system's. Several rows a launch, which takes most of a test's time.
extension BreezyUITests {
  private var card: XCUIElement { app.groups.matching(identifier: "card").firstMatch }
  private var editor: XCUIElement { app.textViews.firstMatch }
  private var text: String { editor.value as? String ?? "" }

  /// Opens a board of one card and edits it, its caret at the end.
  private func edit(_ front: String = #"Plan the offsite\nVenue, dates, budget"#) {
    continueAfterFailure = true
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "\#(front)", "notes": "On the back", "color": 1}]}"#)
    XCTAssertTrue(card.waitForExistence(timeout: 5))
    card.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).doubleClick()
    XCTAssertTrue(editor.waitForExistence(timeout: 5))
    XCTAssertEqual(editor.label, "Card")
  }

  private func press(_ key: XCUIKeyboardKey, _ mods: XCUIElement.KeyModifierFlags = []) { app.typeKey(key, modifierFlags: mods) }

  /// A point of the card in points of its own, whatever the zoom.
  private func point(_ x: Double, _ y: Double) -> XCUICoordinate {
    let scale = card.frame.width / 240
    return card.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x * scale, dy: y * scale))
  }

  /// What is on the system's pasteboard, every item in all its types, put back after `body`.
  private func withPasteboard(_ body: (NSPasteboard) -> Void) {
    let pb = NSPasteboard.general
    let kept = (pb.pasteboardItems ?? []).map { item in
      let copy = NSPasteboardItem()
      for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
      return copy
    }
    body(pb)
    pb.clearContents()
    pb.writeObjects(kept)
  }

  func testThePasteboardIsPutBackWhole() {
    withPasteboard { pb in
      let image = NSPasteboardItem(), file = NSPasteboardItem()
      image.setData(Data([1, 2, 3]), forType: .png)
      image.setString("a picture", forType: .string)
      file.setString("file:///tmp/a.pdf", forType: .fileURL)
      pb.clearContents()
      pb.writeObjects([image, file])
      withPasteboard { pb in
        pb.clearContents()
        pb.setString("a test's", forType: .string)
      }
      let items = pb.pasteboardItems ?? []
      XCTAssertEqual(items.count, 2)
      XCTAssertEqual(items.first?.data(forType: .png), Data([1, 2, 3]))
      XCTAssertEqual(items.first?.string(forType: .string), "a picture")
      XCTAssertEqual(items.last?.string(forType: .fileURL), "file:///tmp/a.pdf")
    }
  }

  /// D1, D2, D3, D5 and D13.
  func testTheMacsKeysInAnEditor() {
    edit()
    func caret(_ key: XCUIKeyboardKey, _ mods: XCUIElement.KeyModifierFlags, _ with: String, _ line: UInt = #line) {
      press(key, mods)
      app.typeText("|")
      XCTAssertEqual(text, with, line: line)
      press(.delete)
    }
    caret(.leftArrow, .option, "Plan the offsite\nVenue, dates, |budget")
    caret(.leftArrow, .command, "Plan the offsite\n|Venue, dates, budget")
    caret(.upArrow, .command, "|Plan the offsite\nVenue, dates, budget")
    caret(.rightArrow, .option, "Plan| the offsite\nVenue, dates, budget")
    caret(.rightArrow, .command, "Plan the offsite|\nVenue, dates, budget")
    caret(.downArrow, .command, "Plan the offsite\nVenue, dates, budget|")
    caret(XCUIKeyboardKey(rawValue: "a"), .control, "Plan the offsite\n|Venue, dates, budget")
    caret(XCUIKeyboardKey(rawValue: "e"), .control, "Plan the offsite\nVenue, dates, budget|")
    caret(XCUIKeyboardKey(rawValue: "p"), .control, "Plan the offsite|\nVenue, dates, budget")
    caret(XCUIKeyboardKey(rawValue: "n"), .control, "Plan the offsite\nVenue, dates, b|udget")
    press(XCUIKeyboardKey(rawValue: "k"), .control)
    XCTAssertEqual(text, "Plan the offsite\nVenue, dates, b")
    press(XCUIKeyboardKey(rawValue: "y"), .control)
    XCTAssertEqual(text, "Plan the offsite\nVenue, dates, budget")

    press(.delete, .option)
    XCTAssertEqual(text, "Plan the offsite\nVenue, dates, ")
    press(.delete, .command)
    XCTAssertEqual(text, "Plan the offsite\n")
    app.typeText("Trip")
    XCTAssertEqual(text, "Plan the offsite\nTrip")
    press(.upArrow, .command)
    press(.forwardDelete, .option)
    press(.forwardDelete)
    XCTAssertEqual(text, "the offsite\nTrip")

    // the Edit menu's Undo and ⌘Z take back the same typing
    let before = text
    app.typeText("Book ")
    app.menuBars.menuBarItems["Edit"].click()
    app.menuBars.menuItems.matching(NSPredicate(format: "title BEGINSWITH 'Undo'")).firstMatch.click()
    XCTAssertEqual(text, before)
    press(XCUIKeyboardKey(rawValue: "z"), [.command, .shift])
    XCTAssertEqual(text, "Book the offsite\nTrip")
    press(XCUIKeyboardKey(rawValue: "z"), .command)
    XCTAssertEqual(text, before)

    press(.tab)
    XCTAssertEqual(text, "On the back")
    press(.tab)
    XCTAssertEqual(text, before)
    press(.escape)
    XCTAssertEqual(card.label, "the offsite")
    press(XCUIKeyboardKey(rawValue: "z"), .command)
    XCTAssertEqual(card.label, "Plan the offsite")
  }

  /// B1 to B4, C1 and C5.
  func testTheSystemsPasteboardInAnEditor() {
    edit("Title")
    withPasteboard { pb in
      func paste(_ s: String) -> String {
        pb.clearContents()
        pb.setString(s, forType: .string)
        press(XCUIKeyboardKey(rawValue: "a"), .command)
        press(XCUIKeyboardKey(rawValue: "v"), .command)
        return text
      }
      XCTAssertEqual(paste("a\r\nb\r\n\r\nc\rd"), "a\nb\n\nc\nd")
      XCTAssertEqual(card.label, "a", "the title is the first line")
      for s in ["ก\u{200B}ข", "می\u{200C}خواهم"] { XCTAssertEqual(paste(s).unicodeScalars.map(\.value), s.unicodeScalars.map(\.value)) }
      for emoji in ["👍🏽", "🇩🇪", "👨‍👩‍👧", "1️⃣", "🏴󠁧󠁢󠁳󠁣󠁴󠁿"] {
        XCTAssertEqual(paste("Plan \(emoji)"), "Plan \(emoji)")
        press(.delete)
        XCTAssertEqual(text, "Plan ", "⌫ after \(emoji)")
      }

      let rich = NSAttributedString(string: "Big green", attributes: [.font: NSFont.boldSystemFont(ofSize: 40), .foregroundColor: NSColor(srgbRed: 0, green: 1, blue: 0, alpha: 1)])
      pb.clearContents()
      pb.writeObjects([rich])
      XCTAssertNotNil(pb.data(forType: .rtf))
      press(XCUIKeyboardKey(rawValue: "a"), .command)
      press(XCUIKeyboardKey(rawValue: "v"), .command)
      XCTAssertEqual(text, "Big green")
      let shot = NSBitmapImageRep(data: card.screenshot().pngRepresentation)!
      let green = (0..<shot.pixelsWide).reduce(0) { n, x in
        n + (0..<shot.pixelsHigh).filter { y in
          guard let c = shot.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { return false }
          return c.greenComponent > 0.7 && c.redComponent < 0.5 && c.blueComponent < 0.5
        }.count
      }
      XCTAssertEqual(green, 0, "pixels of the copied text's colour")

      let image = NSImage(size: NSSize(width: 4, height: 4), flipped: false) { r in
        NSColor.red.setFill()
        r.fill()
        return true
      }
      pb.clearContents()
      pb.setData(image.tiffRepresentation!, forType: .tiff)
      press(XCUIKeyboardKey(rawValue: "v"), .command)
      app.typeText("!")
      XCTAssertEqual(text, "Big green!", "an image pastes nothing, and the edit goes on")

      pb.clearContents()
      pb.setString("From the menu", forType: .string)
      press(XCUIKeyboardKey(rawValue: "a"), .command)
      point(30, 24).rightClick()
      let item = app.menuItems.matching(NSPredicate(format: "title == 'Paste'")).allElementsBoundByIndex.first { $0.isHittable }
      XCTAssertNotNil(item, "the editor's own menu")
      item?.click()
      XCTAssertEqual(text, "From the menu")
    }
    press(.escape)
    app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.8)).rightClick()
    XCTAssertEqual(app.menuItems.allElementsBoundByIndex.filter(\.isHittable).map(\.title), ["New Card", "New Lane", "", "Paste"], "the board's menu, its line without a title")
    press(.escape)
  }

  /// B6, D6 and E2.
  func testTheMouseInAnEditorAndOnTheBoard() {
    edit()
    point(30, 48).doubleClick()
    app.typeText("Place")
    XCTAssertEqual(text, "Plan the offsite\nPlace, dates, budget")
    point(30, 48).doubleClick()
    // a word selected has AppKit look up what can share it, which on CI kept the app from seeing the press for 2 s, and a
    // press that seems to move at once selects; and AppKit sees a drag move only once it has begun, some 30 ms in
    point(30, 48).click(forDuration: 3, thenDragTo: point(17, 24), withVelocity: XCUIGestureVelocity(50), thenHoldForDuration: 0.5)
    XCTAssertTrue(text.hasPrefix("Place"), text)
    XCTAssertEqual(text.components(separatedBy: "Place").count, 2, text)
    press(.escape)

    app.terminate()

    // a board larger than its window
    open(#"{"format": 1, "lanes": [], "cards": [{"id": "a", "x": 0, "y": 0, "w": 240, "text": "Near", "color": 1}, {"id": "b", "x": 2400, "y": 1800, "w": 240, "text": "Far", "color": 2}]}"#)
    let near = app.groups.matching(NSPredicate(format: "identifier == 'card' AND label == 'Near'")).firstMatch
    XCTAssertTrue(near.waitForExistence(timeout: 5))
    // it opens zoomed out to show the whole board
    press(XCUIKeyboardKey(rawValue: "0"), .command)
    Thread.sleep(forTimeInterval: 1)
    let at = near.frame.origin
    // on the window itself it scrolls nothing; a ⇧ held stays with the event, unturned, so a mouse's is not shown here
    app.scrollViews.firstMatch.scroll(byDeltaX: 0, deltaY: -40)
    Thread.sleep(forTimeInterval: 1)
    XCTAssertLessThan(near.frame.minY, at.y - 5)
    XCTAssertEqual(near.frame.minX, at.x, accuracy: 1)
  }

  /// F3: the app killed, with no chance to save, a second after the last key.
  func testTextSurvivesTheAppBeingKilledMidEdit() throws {
    continueAfterFailure = true
    let store = open(#"{"format": 1, "cards": [], "lanes": []}"#).store
    app.windows.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).doubleClick()
    app.typeText("Kept while typing")
    Thread.sleep(forTimeInterval: 1)
    // the app built beside this runner, not another Debug build, which has the same id
    let built = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("Breezy.app").resolvingSymlinksInPath().path
    let id = try XCTUnwrap(Bundle(path: built)?.bundleIdentifier)
    let running = NSRunningApplication.runningApplications(withBundleIdentifier: id).filter { $0.bundleURL?.resolvingSymlinksInPath().path == built }
    guard running.count == 1 else { return XCTFail("\(running.count) running from \(built)") }
    XCTAssertTrue(running[0].forceTerminate())
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 10))
    XCTAssertTrue(try String(contentsOf: store, encoding: .utf8).contains(#""text":"Kept while typing""#))
  }

  /// G6 and G7.
  func testLooksAndNames() throws {
    continueAfterFailure = true
    func light(_ appearance: String) -> CGFloat {
      open(#"{"format": 1, "lanes": [{"id": "l", "x": 0, "y": 0, "w": 480, "h": 720, "title": "Doing"}], "cards": [{"id": "a", "x": 720, "y": 0, "w": 240, "text": "Read me", "color": 1}]}"#, ["-BreezyAppearance", appearance])
      XCTAssertTrue(card.waitForExistence(timeout: 5))
      let shot = NSBitmapImageRep(data: app.windows.firstMatch.screenshot().pngRepresentation)!
      return shot.colorAt(x: shot.pixelsWide / 2, y: shot.pixelsHigh * 9 / 10)!.usingColorSpace(.sRGB)!.brightnessComponent
    }
    XCTAssertLessThan(light("dark"), 0.3)
    app.terminate()
    XCTAssertGreaterThan(light("light"), 0.8)
    XCTAssertEqual(card.label, "Read me")
    XCTAssertEqual(app.groups.matching(identifier: "lane").firstMatch.label, "Doing")
    try app.performAccessibilityAudit(for: [.sufficientElementDescription]) { issue in
      // the system's, empty on a Mac without one
      if issue.element?.elementType == .touchBar { return true }
      XCTFail("\(issue.detailedDescription) \(issue.element?.debugDescription ?? "no element")")
      return true
    }
  }
}
