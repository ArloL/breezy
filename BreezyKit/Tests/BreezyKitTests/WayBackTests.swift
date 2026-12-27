import Testing
@testable import BreezyKit

/// A window 1000 by 600 on cards that writing pans to, 16 in from its edges, as the app's canvas does.
@MainActor private final class Window {
  var view = WayBack.View(x: 0, y: 0, zoom: 1), to: WayBack.View?
  var cards: [String: Rect] = ["low": Rect(x: 24, y: 580, w: 240, h: 48), "mid": Rect(x: 24, y: 300, w: 240, h: 48), "far": Rect(x: 24, y: 2000, w: 240, h: 48)]
  var selection: Set<String> = [], writing: String?, down = false
  private var clock = 0.0, due: [(at: Double, work: @MainActor () -> Void)] = []
  private(set) var pans = 0
  lazy var back = WayBack { [unowned self] in due.append((clock + $0, $1)) }

  init() {
    back.goal = { [unowned self] in to ?? view }
    back.moving = { [unowned self] in to != nil }
    back.area = { Rect(x: 0, y: 0, w: 1000, h: 600) }
    back.rect = { [unowned self] in cards[$0] }
    back.selected = { [unowned self] in selection }
    back.writing = { [unowned self] in writing != nil }
    back.pressed = { [unowned self] in down }
    back.go = { [unowned self] in (to, pans) = ($0, pans + 1) }
  }

  func wait(_ s: Double = 5) {
    let end = clock + s
    while let next = due.indices.filter({ due[$0].at <= end + 1e-9 }).min(by: { due[$0].at < due[$1].at }) {
      let d = due.remove(at: next)
      clock = d.at
      d.work()
    }
    clock = end
  }

  func arrive() { (view, to) = (to ?? view, nil) }

  /// Writes on `id`, which is then `h` tall.
  func write(_ id: String, tall h: Double? = nil) {
    if writing != id {
      back.begin(id)
      (writing, selection) = (id, [id])
    }
    if let h { cards[id]!.h = h }
    guard let r = cards[id] else { return }
    let s = Rect(x: (r.x - view.x) * view.zoom, y: (r.y - view.y) * view.zoom, w: r.w * view.zoom, h: r.h * view.zoom).revealShift(in: back.area(), bottom: true)
    back.within { (view.x, view.y) = (view.x - s.dx / view.zoom, view.y - s.dy / view.zoom) }
  }

  func done() {
    writing = nil
    back.soon()
  }

  func shows(_ id: String) -> Bool {
    let v = to ?? view, r = cards[id]!
    return r.y >= v.y && (r.y + r.h - v.y) * v.zoom <= 600
  }
}

private let start = WayBack.View(x: 0, y: 0, zoom: 1)

@MainActor @Test func theBoardGoesBackAWhileAfterTheWritingToWhereItWas() {
  let w = Window()
  w.write("mid", tall: 600)
  w.write("mid", tall: 48)
  w.write("far")
  #expect(w.view.y > 1000)
  w.cards["far"] = nil
  w.done()
  w.wait(0.59)
  #expect(w.to == nil, "too early")
  w.wait(0.02)
  #expect(w.to == start && w.pans == 1)
}

@MainActor @Test func theCardJustWrittenStaysInSightByTheLeastPan() {
  let w = Window()
  w.write("low", tall: 400)
  w.write("low", tall: 120)
  let there = w.view
  #expect(there.y == 580 + 400 + 16 - 600)
  w.done()
  w.wait()
  #expect(w.shows("low") && w.to?.y == 580 + 120 + 16 - 600)
}

@MainActor @Test func aCardThatGrewNoFurtherThanItMustBeSeenLeavesTheBoardWhereItIs() {
  let w = Window()
  w.write("low", tall: 120)
  w.done()
  w.wait()
  #expect(w.pans == 0 && w.shows("low"))
}

@MainActor @Test func ofACardTooTallToShowWholeTheLineWrittenStaysInSight() {
  let w = Window()
  w.back.begin("low")
  w.cards["low"]!.h = 1200
  w.back.wrote(y: 1160, h: 24)
  w.back.within { w.view.y = 1500 }
  w.back.soon()
  w.wait()
  #expect(w.to == WayBack.View(x: 0, y: 1180, zoom: 1))
}

@MainActor @Test func cardsWrittenOneAfterAnotherHaveOneWayBackToBeforeTheFirst() {
  // the second at once, before the board goes, or while it goes
  for wait in [0.0, 0.3, 0.7] {
    let w = Window()
    w.write("low")
    w.write("far")
    w.cards["far"] = nil
    w.done()
    w.wait(wait)
    #expect((w.to != nil) == (wait > 0.6))
    if let to = w.to { w.view.y = (w.view.y + to.y) / 2 }
    w.back.press { w.to = nil }
    w.write("mid")
    w.wait()
    #expect(w.to == nil, "while one writes, after \(wait)")
    w.done()
    w.wait()
    #expect(w.to == start, "after \(wait)")
  }
}

/// ⇧⌘N one after another down past the window's end, the last left blank, as is one on the way with `blanks`.
@MainActor @Test(arguments: [[9], [4, 9], [8, 9]]) func aBlankCardAfterOthersLeavesTheBoardWhereItIs(blanks: [Int]) {
  let w = Window()
  for i in 0..<10 {
    w.cards["\(i)"] = Rect(x: 24, y: 400 + 72 * Double(i - blanks.filter { $0 < i }.count), w: 240, h: 48)
    w.write("\(i)")
    if blanks.contains(i) { w.cards["\(i)"] = nil }
    if i < 9 { w.done() }
  }
  let there = w.view
  w.selection = []
  w.done()
  #expect(w.back.place == there)
  w.wait()
  #expect(there.y > 300 && w.pans == 0 && w.view == there && w.shows("\(blanks == [8, 9] ? 7 : 8)"))
}

@MainActor @Test func aBlankCardFarFromTheOneBeforeHasTheBoardGoBackAsFarAsThatShows() {
  let w = Window()
  w.write("low")
  w.done()
  w.write("far")
  w.cards["far"] = nil
  w.selection = []
  w.done()
  w.wait()
  #expect(w.shows("low") && w.to?.y == 580 + 48 + 16 - 600)
}

@MainActor @Test func aBlankCardAfterOthersThatWentTooHasTheBoardGoBackToWhereItWas() {
  let w = Window()
  w.write("low")
  w.done()
  w.write("far")
  (w.cards["low"], w.cards["far"], w.selection) = (nil, nil, [])
  w.done()
  w.wait()
  #expect(w.to == start)
}

@MainActor @Test func aBoardOnceBackHasTheNextWayBackBeginWhereItIs() {
  let w = Window()
  w.write("far")
  w.cards["far"] = nil
  w.done()
  w.wait()
  w.arrive()
  w.view.y = 100
  w.write("low", tall: 400)
  w.write("low", tall: 48)
  w.done()
  w.wait()
  #expect(w.to?.y == 100)
}

@MainActor @Test func aBoardScrolledOrZoomedMeanwhileStays() {
  for (when, move) in [("writing", { $0.view.y += 50 }), ("writing", { $0.view.zoom = 1.25 }), ("after", { $0.view.y += 50 }), ("after", { $0.view.zoom = 0.8 })] as [(String, @MainActor (Window) -> Void)] {
    let w = Window()
    w.write("far")
    if when == "writing" { move(w) }
    w.write("far")
    w.done()
    if when == "after" { move(w) }
    #expect(w.back.place == nil)
    w.wait()
    #expect(w.pans == 0, "\(when)")
  }
}

@MainActor @Test func theBoardStaysUnderAButtonHeldAndGoesBackAfterItOrNotAtAllOnceHeldForLong() {
  for (held, pans) in [(1.0, 1), (5.0, 0)] {
    let w = Window()
    w.write("far")
    w.cards["far"] = nil
    w.done()
    w.down = true
    w.back.press {}
    w.wait(held)
    #expect(w.pans == 0)
    w.down = false
    w.wait()
    #expect(w.pans == pans, "held for \(held) s")
  }
}

@MainActor @Test func aPressAsTheBoardGoesBackStopsItThereForAWhile() {
  let w = Window()
  w.write("far")
  w.cards["far"] = nil
  w.done()
  w.wait(0.7)
  #expect(w.to == start)
  w.view.y = 700
  w.back.press { w.to = nil }
  w.wait(0.5)
  #expect(w.to == nil)
  w.wait(0.2)
  #expect(w.to == start)
}

@MainActor @Test func theOtherMovingTheCardHasItInSightWhereItWent() {
  let w = Window()
  w.write("mid")
  w.cards["mid"]!.y = 900
  w.back.within { w.view.y += 600 }
  w.done()
  w.wait()
  #expect(w.shows("mid") && w.to?.y == 900 + 48 + 16 - 600)
}

@MainActor @Test func whatIsSelectedStaysInSightToo() {
  let w = Window()
  w.write("far")
  w.done()
  w.selection = ["low"]
  w.cards["far"] = nil
  w.wait()
  #expect(w.shows("low") && w.to?.y == 580 + 48 + 16 - 600)
}

@MainActor @Test func aLaneNamedStraightAfterACardKeepsTheWayBackAndAloneHasNone() {
  let w = Window()
  w.cards["lane"] = Rect(x: 400, y: 0, w: 288, h: 48)
  w.write("far")
  w.done()
  w.selection = []
  w.back.begin("lane", lane: true)
  w.back.soon()
  w.wait()
  #expect(w.to == start)
  w.arrive()
  w.wait()
  w.back.begin("lane", lane: true)
  w.back.within { w.view.y = 200 }
  w.back.soon()
  w.wait()
  #expect(w.to == nil && w.view.y == 200)
}

@MainActor @Test func aBoardLeftWhileOneWritesKeepsThePlaceItGoesBackToAndGoesNowhere() {
  let w = Window()
  #expect(w.back.place == nil)
  w.write("far")
  w.cards["far"] = nil
  w.done()
  #expect(w.back.place == start)
  w.wait(0.7)
  #expect(w.back.place == start, "on its way")
  let left = Window()
  left.write("far")
  left.done()
  left.back.stay()
  left.wait()
  #expect(left.pans == 0 && left.back.place == nil)
}
