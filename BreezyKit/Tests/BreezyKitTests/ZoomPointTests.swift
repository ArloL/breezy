import Foundation
import Testing
@testable import BreezyKit

@Test func aZoomByAKeyHoldsStillWhereTheWebsDoes() throws {
  let cases = try #require(try JSONSerialization.jsonObject(with: fixture("zoom-point.json")) as? [String: Any])["cases"] as! [[String: Any]]
  for c in cases {
    let rect = { (v: Any) in
      let n = (v as! [NSNumber]).map(\.doubleValue)
      return Rect(x: n[0], y: n[1], w: n[2], h: n[3])
    }
    let by = (c["by"] as! NSNumber).doubleValue, selected = (c["selected"] as! [Any]).map(rect)
    let p = Rect.zoomPoint(selected, in: rect(c["view"]!), by: by)
    guard let want = (c["point"] as? [NSNumber])?.map(\.doubleValue) else {
      #expect(p == nil, "\(c["name"]!)")
      continue
    }
    let got = try #require(p, "\(c["name"]!)"), r = selected[0], ends = rect(c["ends"]!)
    #expect(abs(got.x - want[0]) < 1e-6 && abs(got.y - want[1]) < 1e-6, "\(c["name"]!): \(got)")
    #expect(abs(got.x + (r.x - got.x) * by - ends.x) < 1e-6 && abs(got.y + (r.y - got.y) * by - ends.y) < 1e-6 && r.w * by == ends.w && r.h * by == ends.h, "\(c["name"]!)")
  }
}

@MainActor @Test func aZoomKeyHoldsTheMiddleOfWhatIsSelectedOrWrittenIn() {
  let c = CanvasCore(model: BoardModel(board: board([card("a", 0, 0), card("b", 600, 300), card("far", 9000, 0)], [lane("l", 0, 480, 288, 240)])))
  c.heightOf = h48
  let view = Rect(x: -600, y: -300, w: 2400, h: 1600)
  let point = { (writing: String?) in c.zoomPoint(in: view, by: 1.25, writing: writing) }
  #expect(point(nil) == nil)
  c.selection = ["far"]
  #expect(point(nil) == nil)
  c.selection = ["a"]
  #expect(point(nil) == Point(x: 120, y: 24))
  c.selection = ["l"]
  #expect(point(nil) == Point(x: 144, y: 600))
  c.selection = ["a", "b", "far"]
  #expect(point(nil) == Point(x: 420, y: 174))
  c.selection = []
  #expect(point("a") == Point(x: 120, y: 24))
  // turned, its back
  c.turned = "a"
  #expect(point("a") == Point(x: Metrics.backWidth / 2, y: Metrics.backMinHeight / 2))
}
