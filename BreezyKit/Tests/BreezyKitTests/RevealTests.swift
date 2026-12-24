import Foundation
import Testing
@testable import BreezyKit

@Test func aRectTooTallShowsItsTopUnlessAskedForItsBottom() {
  let tall = Rect(x: 16, y: 300, w: 370, h: 600), area = Rect(x: 0, y: 120, w: 402, h: 418)
  #expect(tall.revealShift(in: area).dy == tall.revealShift(in: area, bottom: false).dy)
  #expect(tall.revealShift(in: area).dy != tall.revealShift(in: area, bottom: true).dy)
}

@Test func revealShiftsAsTheWebDoes() throws {
  let cases = try #require(try JSONSerialization.jsonObject(with: fixture("reveal.json")) as? [String: Any])["cases"] as! [[String: Any]]
  for c in cases {
    let n = { (k: String) in (c[k] as! [NSNumber]).map(\.doubleValue) }
    let a = n("area"), r = n("rect"), shift = n("shift")
    let s = Rect(x: r[0], y: r[1], w: r[2], h: r[3])
      .revealShift(in: Rect(x: a[0], y: a[1], w: a[2] - a[0], h: a[3] - a[1]), pad: (c["pad"] as! NSNumber).doubleValue, bottom: c["prefer"] as! String == "bottom")
    #expect([s.dx, s.dy] == shift, "\(c["name"]!)")
  }
}

@Test func ofARectTooBigForTheWindowThePieceAroundTheHitIsShown() {
  let tall = Rect(x: 480, y: 0, w: 288, h: 4800), wide = Rect(x: 0, y: 0, w: 4800, h: 480)
  let piece = { (r: Rect, x: Double, y: Double) in r.fitted(1000, 600, around: Rect(x: x, y: y, w: 60, h: 24)) }
  #expect(piece(tall, 496, 12) == Rect(x: 480, y: 0, w: 288, h: 600))
  #expect(piece(tall, 496, 2388) == Rect(x: 480, y: 2100, w: 288, h: 600))
  #expect(piece(tall, 496, 4770) == Rect(x: 480, y: 4200, w: 288, h: 600))
  #expect(piece(wide, 16, 12) == Rect(x: 0, y: 0, w: 1000, h: 480))
  #expect(piece(wide, 2000, 12) == Rect(x: 1530, y: 0, w: 1000, h: 480))
  #expect(piece(wide, 4724, 12) == Rect(x: 3800, y: 0, w: 1000, h: 480))
}

@Test func aRectThatFitsIsShownWholeWhereverTheHitIs() {
  let r = Rect(x: 24, y: 72, w: 1000, h: 600)
  #expect(r.fitted(1000, 600, around: Rect(x: 900, y: 640, w: 60, h: 24)) == r)
}

@Test func theViewGoesWithTheCardOneWritesInAsOthersMoveItUnlessItsPersonMovesTheViewOrNothingOfItShows() {
  let view = Rect(x: 0, y: 0, w: 1200, h: 800), was = Rect(x: 24, y: 600, w: 240, h: 48)
  var now = was
  now.y += 120
  #expect(was.followShift(to: now, in: view, moving: false) == Vector(dx: 0, dy: 120))
  #expect(now.followShift(to: was, in: view, moving: false) == Vector(dx: 0, dy: -120))
  #expect(was.followShift(to: was, in: view, moving: false) == Vector())
  #expect(was.followShift(to: now, in: view, moving: true) == Vector())
  // a strip of it shows, at any side
  for at in [(24.0, 799.0), (24, -47), (-239, 400), (1199, 400)] {
    #expect(Rect(x: at.0, y: at.1, w: 240, h: 48).followShift(to: now, in: view, moving: false) != Vector())
  }
  for at in [(24.0, 800.0), (24, -48), (-240, 400), (1200, 400)] {
    #expect(Rect(x: at.0, y: at.1, w: 240, h: 48).followShift(to: now, in: view, moving: false) == Vector())
  }
}

/// As drop-sight.test.ts has it for the web. The lane rests at `r`, was let go at `held`.
@Test(arguments: [
  (name: "moved off to the left, it is shown", r: Rect(x: -312, y: 100, w: 288, h: 400), held: Point(x: 0, y: 100), s: Vector(dx: 328, dy: 0)),
  (name: "moved, and still in view, it stays", r: Rect(x: 672, y: 100, w: 288, h: 400), held: Point(x: 408, y: 100), s: Vector()),
  (name: "let go half out of sight, it stays", r: Rect(x: -150, y: 100, w: 288, h: 400), held: Point(x: -150, y: 100), s: Vector()),
  (name: "a sliver more hidden, under a grid step, stays", r: Rect(x: -163, y: 100, w: 288, h: 400), held: Point(x: -150, y: 100), s: Vector()),
  (name: "larger than the window, its top left is shown", r: Rect(x: -1200, y: -100, w: 1100, h: 900), held: Point(x: 0, y: -100), s: Vector(dx: 1216, dy: 116)),
])
func theViewFollowsALaneADropSentOutOfSight(c: (name: String, r: Rect, held: Point, s: Vector)) {
  let held = Rect(x: c.held.x, y: c.held.y, w: c.r.w, h: c.r.h)
  #expect(c.r.followDropShift(from: held, in: Rect(x: 0, y: 0, w: 1000, h: 600), step: 24, whole: true) == c.s, "\(c.name)")
}

@Test func ofACardTooTallToShowTheLineBeingWrittenKeepsItsMargin() {
  let card = Rect(x: 0, y: 0, w: 240, h: 1200), last = Rect(x: 12, y: 1176, w: 1, h: 20)
  // the view ends on the line's lower edge
  let view = Rect(x: -100, y: 596, w: 800, h: 600)
  let shown = card.writingRect(caret: last, height: view.h)
  #expect(shown == Rect(x: -16, y: 1160, w: 272, h: 52))
  #expect(shown.revealShift(in: view, pad: 0) == Vector(dx: 0, dy: -16))
  // one that fits shows whole
  #expect(card.writingRect(caret: last, height: 1232) == Rect(x: -16, y: -16, w: 272, h: 1232))
}
