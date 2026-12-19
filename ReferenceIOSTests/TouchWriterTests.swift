import XCTest

// On an Xcode older than the booted Simulator's iOS, whose schemes find no destination, build the target and run it there:
//   out=$PWD/build/reference-ios
//   xcodebuild build -project Breezy.xcodeproj -target BreezyReferenceIOSTests -sdk iphonesimulator ARCHS=arm64 SYMROOT=$out OBJROOT=$out/obj
//   xcrun simctl spawn booted "$(xcrun --sdk iphonesimulator --show-sdk-platform-path)/Developer/Library/Xcode/Agents/xctest" \
//     $out/Debug-iphonesimulator/BreezyReferenceIOSTests.xctest

final class TouchWriterTests: XCTestCase {
  let shown = TouchWriter.Shown(zoom: 1, cam: CGPoint(x: 10, y: 20), view: CGSize(width: 375, height: 650), board: CGRect(x: -100, y: -100, width: 200, height: 200))

  func col(_ s: TouchWriter.Stroke, _ f: String) -> [Double?] { s.frames.rows.map { $0[TouchWriter.fields.firstIndex(of: f)!] } }

  /// Frames at 60 Hz from `t` until the stroke ends.
  func finish(_ w: inout TouchWriter, from t: Double) throws -> TouchWriter.Stroke {
    for i in 0..<200 { if let s = w.frame(t: t + Double(i) / 60, shown: shown, zooming: false) { return s } }
    struct NeverEnded: Error {}
    throw NeverEnded()
  }

  func testPinchKeepsFingersAndTheirSpread() throws {
    var w = TouchWriter(name: "pinch")
    XCTAssertNil(w.frame(t: 9.99, shown: shown, zooming: false))
    w.touch(t: 10, id: 0, phase: .down, at: CGPoint(x: 100, y: 300))
    w.touch(t: 10, id: 1, phase: .down, at: CGPoint(x: 200, y: 300))
    _ = w.frame(t: 10.01, shown: shown, zooming: false)
    w.touch(t: 10.02, id: 1, phase: .move, at: CGPoint(x: 300, y: 300))
    _ = w.frame(t: 10.03, shown: shown, zooming: true)
    _ = w.frame(t: 10.04, shown: shown, zooming: true)
    w.touch(t: 10.05, id: 0, phase: .up, at: CGPoint(x: 100, y: 300))
    _ = w.frame(t: 10.06, shown: shown, zooming: true)
    w.touch(t: 10.07, id: 1, phase: .up, at: CGPoint(x: 300, y: 300))
    let s = try finish(&w, from: 10.08)
    XCTAssertEqual(col(s, "t").prefix(4), [-10, 10, 30, 40])
    XCTAssertEqual(col(s, "f1x").prefix(5), [nil, 100, 100, 100, 300])
    XCTAssertEqual(col(s, "f2x").prefix(5), [nil, 200, 300, 300, nil])
    XCTAssertEqual(col(s, "px").prefix(5), [nil, 150, 200, 200, 300])
    XCTAssertEqual(col(s, "magnify").prefix(4), [0, 0, 1, 0])
    XCTAssertEqual(col(s, "gesture").prefix(6), [0, 0, 1, 2, 3, 0])
    XCTAssertEqual(s.touches.map(\.t), [0, 0, 20, 50, 70])
    XCTAssertGreaterThanOrEqual(col(s, "t").last!!, 1570)
  }

  func testFieldsMatchTheChecker() throws {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../scripts/frames/fields.json").standardized
    XCTAssertEqual(TouchWriter.fields, try JSONDecoder().decode([String: [String]].self, from: Data(contentsOf: url))["common"]!)
  }

  func testOptionsReadTheLaunchArguments() {
    let o = Options(arguments: ["app", "--start", "0.5,-10,20", "--frame", "0,50,375,650", "--name", "flick", "--rate", "0.99", "--out"])
    XCTAssertEqual(o.zoom, 0.5)
    XCTAssertEqual(o.cam, CGPoint(x: -10, y: 20))
    XCTAssertEqual(o.frame, CGRect(x: 0, y: 50, width: 375, height: 650))
    XCTAssertEqual(o.name, "flick")
    XCTAssertEqual(o.rate.rawValue, 0.99)
    XCTAssertNil(o.out)
  }

  @MainActor func testBoardOpensWhereTheWebsDoes() {
    let s = BoardScroll(frame: CGRect(x: 0, y: 50, width: 375, height: 650), side: 40032)
    for (zoom, cam) in [(1.0, CGPoint(x: -187, y: -300)), (0.25, CGPoint(x: -20016, y: -20016)), (2, CGPoint(x: 1000, y: 500))] {
      s.show(zoom: zoom, cam: cam)
      XCTAssertEqual(s.shown.zoom, zoom, accuracy: 1e-6)
      XCTAssertEqual(s.shown.cam.x, cam.x, accuracy: 1)
      XCTAssertEqual(s.shown.cam.y, cam.y, accuracy: 1)
    }
    XCTAssertEqual(s.shown.board, CGRect(x: -20016, y: -20016, width: 40032, height: 40032))
  }
}
