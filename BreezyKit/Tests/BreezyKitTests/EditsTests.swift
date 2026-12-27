import Foundation
import Testing
@testable import BreezyKit

@Test func snapRoundsToTheNearestGridLine() {
  #expect(Metrics.grid == 24)
  #expect(snap(35) == 24)
  #expect(snap(37) == 48)
  #expect(snap(-37) == -48)
}

@Test func addCardSnapsAndStartsEmpty() {
  var b = board()
  let id = b.addCard(x: 40, y: 56)
  let c = b.card(id)!
  #expect([c.x, c.y, c.w] == [48, 48, 240])
  #expect(c.text == "" && c.notes == nil && c.color == 1)
  #expect(b.cards.count == 1)
}

@Test func moveCardsSnapsRelativeToTheDragOrigins() {
  var b = board([card("a", 0, 0), card("b", 48, 24)])
  b.moveCards([Origin(id: "a", x: 0, y: 0), Origin(id: "b", x: 48, y: 24)], dx: 32, dy: 10)
  #expect([b.card("a")!.x, b.card("a")!.y, b.card("b")!.x, b.card("b")!.y] == [24, 0, 72, 24])
}

@Test func finishEditTrimsTrailingWhitespace() {
  var b = board([card("a", 0, 0, "Idea\nmore\n\n")])
  b.finishEdit("a")
  #expect(b.card("a")!.text == "Idea\nmore")
}

@Test func finishEditTrimsNotesAndDropsBlankOnes() {
  var b = board([card("a", 0, 0), card("b", 0, 0)])
  b.setNotes("a", "As a user\n\n")
  b.setNotes("b", " \n")
  b.finishEdit("a")
  b.finishEdit("b")
  #expect(b.card("a")!.notes == "As a user")
  #expect(b.card("b")!.notes == nil)
}

@Test func aCardWithOnlyNotesIsKeptOneBlankOnBothSidesIsRemoved() {
  var b = board([card("a", 0, 0, ""), card("b", 0, 0, "")])
  b.setNotes("a", "details")
  b.finishEdit("a")
  b.finishEdit("b")
  #expect(b.cards.map(\.id) == ["a"])
}

@Test func setColorChangesCardsOnly() {
  var b = board([card("a", 0, 0)], [lane("l", 0, 0)])
  b.setColor(["l"], 2)
  #expect(b.card("a")!.color == 1)
  b.setColor(["a", "l"], 4)
  #expect(b.card("a")!.color == 4)
}

@Test func removeDeletesALaneButNotTheCardsOnIt() {
  var b = board([card("a", 24, 72)], [lane("l", 0, 0)])
  b.remove(["l"])
  #expect(b.lanes.isEmpty && b.cards.count == 1)
  b.remove(["a"])
  #expect(b.cards.isEmpty)
}

@Test func cardsInLaneCountsCardsWhoseCentreIsInside() {
  let b = board([card("in", 360, 0), card("out", 384, 0)], [lane("l", 0, 0, 480, 720)])
  #expect(b.cardsInLane("l", heightOf: h48).map(\.id) == ["in"])
}

@Test func moveLaneCarriesItsCardsByTheSnappedDelta() {
  var b = board([card("a", 24, 72)], [lane("l", 0, 0)])
  b.moveLane(Origin(id: "l", x: 0, y: 0), cards: [Origin(id: "a", x: 24, y: 72)], dx: 61, dy: -14)
  #expect([b.lane("l")!.x, b.lane("l")!.y] == [72, -24])
  #expect([b.card("a")!.x, b.card("a")!.y] == [96, 48])
}

@Test func openSpotFindsTheNearestPlaceLeftOfOrAboveAnItem() {
  let s = board([], [lane("l", 600, 0, 480, 720)]).openSpot(w: 288, h: 200, near: 500, 100, heightOf: h48)
  #expect([s.x, s.y] == [288, 96])
  let t = board([], [lane("l", 0, 600, 720, 480)]).openSpot(w: 200, h: 288, near: 100, 500, heightOf: h48)
  #expect([t.x, t.y] == [96, 288])
}

@Test func aLaneOffTheOriginCarriesItsCardsByTheDistanceItMoved() {
  var b = board([card("a", 72, 96)], [lane("l", 48, 24)])
  b.moveLane(Origin(id: "l", x: 48, y: 24), cards: [Origin(id: "a", x: 72, y: 96)], dx: 61, dy: 50)
  #expect([b.lane("l")!.x, b.lane("l")!.y] == [120, 72])
  #expect([b.card("a")!.x, b.card("a")!.y] == [144, 144])
}

@Test func rectsTouchingAtAnEdgeDoNotOverlapAndAnEdgeIsInside() {
  let r = Rect(x: 0, y: 0, w: 10, h: 10)
  for o in [Rect(x: 10, y: 0, w: 5, h: 5), Rect(x: -5, y: 0, w: 5, h: 5), Rect(x: 0, y: 10, w: 5, h: 5), Rect(x: 0, y: -5, w: 5, h: 5)] {
    #expect(!r.intersects(o))
  }
  #expect(!r.sharesColumn(with: Rect(x: 10, y: 50, w: 5, h: 5)))
  #expect(!r.sharesColumn(with: Rect(x: -5, y: 50, w: 5, h: 5)))
  #expect(r.contains(0, 0) && r.contains(10, 10))
  #expect(Metrics.laneWidth == 288)
}

@Test func resizeLaneSnapsAndKeepsAMinimumSize() {
  var b = board([], [lane("l", 0, 0)])
  b.resizeLane("l", w: 520, h: 10)
  #expect([b.lane("l")!.w, b.lane("l")!.h] == [528, 96])
}

@Test func cardsInRectFindsOverlappingCards() {
  let b = board([card("a", 0, 0), card("b", 480, 480)])
  #expect(b.cardsInRect(Rect(x: 228, y: 36, w: 60, h: 60), heightOf: h48).map(\.id) == ["a"])
}

private struct CardSpotCase: Decodable { let name: String; let lanes: [[Double]]; let loose: [[Double]]?; let middle, want: [Double] }

/// web/test/rules.test.ts plays the same.
@Test func cardSpotWithTheViewsMiddleThere() throws {
  for c in try JSONDecoder().decode([CardSpotCase].self, from: fixture("card-spot.json")) {
    let loose = c.loose ?? []
    let b = Board(cards: loose.enumerated().map { card("\($0)", $1[0], $1[1]) }, lanes: c.lanes.map { Lane(id: "l\($0[0])", x: $0[0], y: 0, w: $0[1], h: 720, title: "") })
    let s = b.cardSpot(near: c.middle[0] - Metrics.cardWidth / 2, c.middle[1] - Metrics.grid) { loose[Int($0)!][2] }
    #expect([s.x, s.y] == c.want, "\(c.name)")
  }
}

@Test func cardSpotIsTheLanesEndThereElseClearOfEverything() {
  let b = board([card("a", 600, 0), card("b", 24, 72)], [lane("l", 0, 0, 288, 720)])
  let inLane = b.cardSpot(near: 30, 200, heightOf: h48)
  #expect([inLane.x, inLane.y] == [24, 672])
  let beside = b.cardSpot(near: 600, 30, heightOf: h48)
  #expect([beside.x, beside.y] == [600, 72])
}

@Test func openSpotIsTheNearestPlaceAGridClearOfEverything() {
  let b = board([card("a", 600, 0)], [lane("l", 0, 0, 480, 720)])
  let s = b.openSpot(w: 288, h: 720, near: 120, 0, heightOf: h48)
  #expect([s.x, s.y] == [504, 72])
  let free = b.openSpot(w: 288, h: 720, near: 130, 1000, heightOf: h48)
  #expect([free.x, free.y] == [120, 1008])
}

@Test func openSpotKeepsAGridClearOfAnItemRightOfOrBelowIt() {
  let right = board([card("a", 252, 0)], []).openSpot(w: 240, h: 48, near: 0, 0, heightOf: h48)
  #expect([right.x, right.y] == [-24, 0])
  let below = board([card("a", 0, 60)], []).openSpot(w: 240, h: 48, near: 0, 0, heightOf: h48)
  #expect([below.x, below.y] == [0, -24])
}

struct NewLane: Decodable {
  var name: String, lanes: [[Double]], cards: [[Double]]?, after: [Int]?, near: [Double]?, pointed: Bool?, want: [Double]
}

/// Made near `near`, else at the origin, `pointed` there by one seeing a view 1000 × 800, after the lanes of those numbers, the last made last; rules.test.ts plays the same.
@Test func aNewLaneGoesRightOfTheLastOneMade() throws {
  for c in try JSONDecoder().decode([NewLane].self, from: fixture("new-lane.json")) {
    let b = board((c.cards ?? []).enumerated().map { card("c\($0)", $1[0], $1[1]) }, c.lanes.enumerated().map { lane("\($0)", $1[0], $1[1], $1[2], $1[3]) })
    let s = b.laneSpot(near: c.near?[0] ?? 0, c.near?[1] ?? 0, after: (c.after ?? []).map(String.init), in: c.pointed == true ? Rect(x: 0, y: 0, w: 1000, h: 800) : nil, heightOf: h48)
    #expect([s.x, s.y] == c.want, "\(c.name)")
  }
}

private struct LanesClear: Decodable {
  var name: String, lanes: [[Double]], cards: [[Double]]?, loose: [[Double]]?, also: [[Double]]?, want: [Double], cardsWant: [[Double]]?
  enum CodingKeys: String, CodingKey { case name, lanes, cards, loose, also, want, cardsWant = "cards want" }
}

/// The first lane let go there with `cards`, `also` where others' lanes are drawn; rules.test.ts plays the same.
@Test func aLaneLetGoOnAnotherMovesClearOfIt() throws {
  for c in try JSONDecoder().decode([LanesClear].self, from: fixture("lanes-clear.json")) {
    let cards = (c.cards ?? []).enumerated().map { card("c\($0)", $1[0], $1[1]) }, loose = (c.loose ?? []).enumerated().map { card("f\($0)", $1[0], $1[1]) }
    var b = board(cards + loose, c.lanes.enumerated().map { lane("\($0)", $1[0], $1[1], $1[2], $1[3]) })
    let before = b
    b.clearLane("0", carrying: cards.map(\.id), also: (c.also ?? []).map { Rect(x: $0[0], y: $0[1], w: $0[2], h: $0[3]) })
    #expect(b.lanes[0] == lane("0", c.want[0], c.want[1], c.lanes[0][2], c.lanes[0][3]), "\(c.name)")
    #expect(b.cards.prefix(cards.count).map { [$0.x, $0.y] } == c.cardsWant ?? c.cards ?? [], "\(c.name)")
    #expect(Array(b.lanes.dropFirst()) == Array(before.lanes.dropFirst()) && Array(b.cards.dropFirst(cards.count)) == loose, "\(c.name)")
  }
}

private struct LaneResize: Decodable {
  var name: String, lanes: [[Double]], also: [[Double]]?, cards: [[Double]]?, loose: [[Double]]?, theirs: [[Double]]?, to: [[Double]], want: [Double], cardsWant: [[Double]]?, drawn: [Double]?
  enum CodingKeys: String, CodingKey { case name, lanes, also, cards, loose, theirs, to, want, cardsWant = "cards want", drawn }
}

/// The first lane's corner dragged to each size of `to` in turn, `also` where others' lanes are drawn; `drawn` is the
/// size it shows at the last, off the grid. `cards` were in it when the drag began and go along, `loose` ones were not,
/// and `theirs` were in it too, held or written in by another. rules.test.ts plays the same.
@Test func aLaneResizedStopsAGridShortOfTheNextLaneAndTakesItsCardsAlong() throws {
  for c in try JSONDecoder().decode([LaneResize].self, from: fixture("lane-resize.json")) {
    let cards = (c.cards ?? []).enumerated().map { card("c\($0)", $1[0], $1[1]) }, loose = (c.loose ?? []).enumerated().map { card("f\($0)", $1[0], $1[1]) }
    let theirs = (c.theirs ?? []).enumerated().map { card("t\($0)", $1[0], $1[1]) }
    var b = board(cards + loose + theirs, c.lanes.enumerated().map { lane("\($0)", $1[0], $1[1], $1[2], $1[3]) })
    let before = b, carried = b.carry("0", w: c.lanes[0][2], heightOf: h48, taken: Set(theirs.map(\.id)))
    #expect(carried.cards.map(\.id) == cards.map(\.id), "\(c.name)")
    var drawn: Vector?
    for to in c.to { drawn = b.resizeLane("0", w: to[0], h: to[1], also: (c.also ?? []).map { Rect(x: $0[0], y: $0[1], w: $0[2], h: $0[3]) }, carrying: carried) }
    #expect(b.lanes[0] == lane("0", c.lanes[0][0], c.lanes[0][1], c.want[0], c.want[1]), "\(c.name)")
    if let want = c.drawn { #expect(drawn.map { [$0.dx, $0.dy] } == want, "\(c.name)") }
    #expect(b.cards.prefix(cards.count).map { [$0.x, $0.y] } == c.cardsWant ?? c.cards ?? [], "\(c.name)")
    #expect(Array(b.lanes.dropFirst()) == Array(before.lanes.dropFirst()) && Array(b.cards.dropFirst(cards.count)) == loose + theirs, "\(c.name)")
  }
}

/// As rules.test.ts's, by the same draws: random corner drags bring a lane near no lane it was clear of, move nothing,
/// and go as far as the pointer or a lane.
@Test func randomCornerDragsBringALaneNearNoLaneItWasClearOf() {
  var seed = 7
  func int(_ n: Int) -> Int {
    seed = (seed * 48271) % 2_147_483_647
    return seed % n
  }
  func near(_ b: Board, _ i: Int) -> [String] {
    let l = b.lanes[i]
    return b.lanes.indices.filter { $0 != i && b.lanes[$0].rect.intersects(Rect(x: l.x - 24, y: l.y - 24, w: l.w + 48, h: l.h + 48)) }.map { b.lanes[$0].id }
  }
  var sum = 0.0
  for round in 0..<400 {
    let n = 2 + int(4)
    var b = board([], (0..<n).map { i in
      let x = 24.0 * Double(int(50)), y = 24.0 * Double(int(50)), w = 96 + 24.0 * Double(int(20)), h = 96 + 24.0 * Double(int(20))
      return lane("\(i)", x, y, w, h)
    })
    for step in 0..<12 {
      let i = int(b.lanes.count), before = b, was = near(b, i)
      let w = Double(int(1400)), h = Double(int(1400))
      let drawn = b.resizeLane(b.lanes[i].id, w: w, h: h)!
      let l = b.lanes[i], o = before.lanes[i], sw = max(96, snap(w)), sh = max(96, snap(h))
      let say: Comment = "round \(round) step \(step): lane \(i) of \(before.lanes.map(\.rect)) to \(w)×\(h)"
      var same = b
      (same.lanes[i].w, same.lanes[i].h) = (o.w, o.h)
      #expect(same == before, say)
      #expect(near(b, i).allSatisfy(was.contains), say)
      #expect(min(o.w, sw) <= l.w && l.w <= max(o.w, sw) && min(o.h, sh) <= l.h && l.h <= max(o.h, sh), say)
      #expect(l.w.truncatingRemainder(dividingBy: 24) == 0 && l.h.truncatingRemainder(dividingBy: 24) == 0 && l.w >= 96 && l.h >= 96, say)
      if sw <= o.w { #expect(l.w == sw, say) }
      if sh <= o.h { #expect(l.h == sh, say) }
      for wide in [true, false] where (wide ? l.w : l.h) < (wide ? sw : sh) {
        var more = b
        if wide { more.lanes[i].w += 24 } else { more.lanes[i].h += 24 }
        #expect(!near(more, i).isEmpty, say)
      }
      #expect(drawn.dx <= max(96, w) && drawn.dy <= max(96, h) && abs(drawn.dx - l.w) < 24 && abs(drawn.dy - l.h) < 24, say)
      var shown = b
      (shown.lanes[i].w, shown.lanes[i].h) = (drawn.dx, drawn.dy)
      #expect(near(shown, i).allSatisfy(was.contains), say)
      var again = b
      again.resizeLane(l.id, w: w, h: h)
      #expect(again == b, say)
      sum += l.w + 2 * l.h + 3 * drawn.dx + 5 * drawn.dy
    }
  }
  // what rules.test.ts's same draws sum to on the web core
  #expect(sum == 27_463_011)
}

/// As rules.test.ts's, by the same draws: random corner drags leave a lane's cards in the columns a card let go there
/// lands in, and nothing else moved.
@Test func randomCornerDragsLeaveALanesCardsInTheColumnsACardLetGoThereLandsIn() {
  var seed = 11
  func int(_ n: Int) -> Int {
    seed = (seed * 48271) % 2_147_483_647
    return seed % n
  }
  func drop(_ b: inout Board, _ id: String, _ x: Double, _ y: Double) -> Card {
    b.cards.append(card(id, x, y))
    b.settle(h48, held: [id], land: true)
    return b.card(id)!
  }
  var sum = 0.0
  for round in 0..<300 {
    let x = 24.0 * Double(int(20)), y = 24.0 * Double(int(20)), w0 = 240 + 24.0 * Double(int(30))
    let lx = x + w0 + 24.0 * Double(int(20)), ly = y + 24.0 * Double(int(20))
    var b = board([card("loose", lx, ly)], [lane("l", x, y, w0, 720), lane("m", x, y + 2400, 288, 720)])
    _ = drop(&b, "other", x + 24, y + 2500)
    let n = 1 + int(5)
    for i in 0..<n {
      let cx = x + Double(int(Int(b.lanes[0].w))) - 120, cy = y + 72 + Double(int(600))
      _ = drop(&b, "c\(i)", cx, cy)
    }
    for step in 0..<6 {
      let before = b, carried = b.carry("l", w: b.lanes[0].w, heightOf: h48)
      // across and down, or down alone
      let w = int(4) != 0 ? 96 + 24.0 * Double(int(40)) + Double(int(24)) : b.lanes[0].w, h = 96 + 24.0 * Double(int(40))
      b.resizeLane("l", w: w, h: h, carrying: carried)
      let say = "round \(round) step \(step): \(before) to \(w)×\(h)"
      // at the width it had, all is where it was; nothing but its own cards moves, and those only across
      if b.lanes[0].w == before.lanes[0].w { #expect(b.cards == before.cards, "\(say)") }
      let ids = Set(carried.cards.map(\.id))
      func flat(_ cs: [Card]) -> [Card] { cs.map { var c = $0; if ids.contains(c.id) { c.x = 0 }; return c } }
      #expect(flat(b.cards) == flat(before.cards), "\(say)")
      #expect(b.lanes[1] == before.lanes[1], "\(say)")
      // with cards it is no narrower than a grid wider than one, or than it was, however narrow it was dragged, and made
      // wider or narrower it shows its border on both sides of each, unless it is still too narrow
      let l = b.lanes[0]
      #expect(carried.cards.isEmpty || l.w >= min(264, before.lanes[0].w), "\(say)")
      if l.w != before.lanes[0].w && l.w >= 264 {
        #expect(carried.cards.allSatisfy { b.card($0.id)!.x >= l.x + 12 && b.card($0.id)!.x + 240 <= l.x + l.w - 12 }, "\(say)")
      }
      // as it is let go
      var was = 0.0
      while b.lanes[0].h > was {
        was = b.lanes[0].h
        b.gravity(h48)
      }
      // a card let go on any of them lands in its column, if the lane was made wider or narrower
      if b.lanes[0].w != before.lanes[0].w {
        for o in carried.cards {
          let c = b.card(o.id)!
          var again = b
          guard b.lanes[0].rect.takes(c.rect(height: 48)) else { continue }
          let dx = Double(int(9)) - 4
          #expect(drop(&again, "new", c.x + dx, c.y + 10).x == c.x, "\(say): \(o.id) at \(c.x)")
        }
      }
      sum += b.cards.enumerated().reduce(0) { $0 + Double($1.offset + 1) * ($1.element.x + 2 * $1.element.y) } + b.lanes[0].w + 3 * b.lanes[0].h
    }
  }
  // what rules.test.ts's same draws sum to on the web core
  #expect(sum == 53926906)
}
