import XCTest
@testable import BreezyReference

/// --edge's board, for pans into its edge (#334): bounded as the edge mode's, with its axes free, and in every frame.
@MainActor
final class EdgeBoardTests: XCTestCase {
  func scrolled(edge: Bool) -> NSScrollView {
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1512, height: 949), styleMask: [.titled], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let scroll = NSScrollView()
    Reference.setUpZoom(scroll, edge: edge)
    window.contentView = scroll
    addTeardownBlock { window.close() }
    return scroll
  }

  func testTheBoardIsBoundedWithAppKitsBandAndFreeAxes() throws {
    let scroll = scrolled(edge: true), clip = scroll.contentView
    XCTAssertEqual(try XCTUnwrap(scroll.documentView).bounds, NSRect(x: 0, y: 0, width: 2388, height: 2388))
    XCTAssertEqual(scroll.horizontalScrollElasticity, .allowed)
    XCTAssertEqual(scroll.verticalScrollElasticity, .allowed)
    XCTAssertFalse(scroll.usesPredominantAxisScrolling)
    let size = clip.bounds.size
    XCTAssertEqual(clip.constrainBoundsRect(NSRect(origin: NSPoint(x: -500, y: -500), size: size)).origin, .zero)
    XCTAssertEqual(clip.constrainBoundsRect(NSRect(origin: NSPoint(x: 5000, y: 5000), size: size)).origin,
                   NSPoint(x: 2388 - size.width, y: 2388 - size.height))
  }

  func testZoomKeepsItsWideBoard() throws {
    let scroll = scrolled(edge: false)
    XCTAssertEqual(try XCTUnwrap(scroll.documentView).bounds.width, Reference.zoomSide)
    XCTAssertEqual(scroll.horizontalScrollElasticity, .automatic)
  }

  func testFramesCarryTheBoard() throws {
    let scroll = scrolled(edge: true)
    scroll.contentView.scroll(to: NSPoint(x: 438, y: 719.5))
    var w = FrameWriter(name: "edge-hold")
    w.scroll(t: 10, dx: 40, dy: 0, phase: 1, momentum: 0, at: CGPoint(x: 700, y: 400), raw: Data([1]))
    w.scroll(t: 10.02, dx: 0, dy: 0, phase: 8, momentum: 0, at: CGPoint(x: 700, y: 400), raw: Data([2]))
    var s: FrameWriter.Stroke?
    var t = 10.01
    while s == nil, t < 13 { s = w.frame(t: t, shown: Reference.shown(scroll)); t += 0.0166 }
    let stroke = try XCTUnwrap(s)
    let at = { (f: String) in stroke.frames.rows[0][FrameWriter.fields.firstIndex(of: f)!] }
    XCTAssertEqual(["boardX", "boardY", "boardW", "boardH"].map(at), [0, 0, 2388, 2388])
    XCTAssertEqual(at("camX"), 438)
  }
}
