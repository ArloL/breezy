import Foundation
import Testing
@testable import BreezyKit

/// Starts a drag of `ids`, as the canvas does: origins plus the layout the others return to.
private func drag(_ b: Board, _ ids: [String]) -> (origins: [Origin], room: Room) {
  let origins = ids.map { Origin(id: $0, x: b.card($0)!.x, y: b.card($0)!.y) }
  return (origins, Room(base: b.layout(excluding: Set(ids)), heightOf: h48))
}

private func stackBoard(_ h: Double = 480) -> Board {
  board([card("a", 24, 72), card("b", 24, 144), card("d", 600, 72)], [lane("l", 0, 0, 480, h)])
}

@Test func aLaneThatGrowsOverALooseCardBelowItStacksThatCardAtOnce() {
  var b = board([card("a", 24, 72), card("b", 24, 120), card("c", 24, 168), card("loose", 24, 230)], [lane("l", 0, 0, 480, 240)])
  b.gravity(h48)
  #expect(ys(b, "a", "b", "c", "loose") == [72, 144, 216, 288])
  #expect(b.lanes[0].h == 360)
}

struct AtEnd: Decodable {
  struct Drop: Decodable { var ids: [String], y: Double }
  var name: String, lane: Double, below: Double?, cards: [String: [Double]], drop: Drop?, click: Double?, want: [String: Double]
}

/// A lane from the top to `lane`, its cards at x 24, those to `drop` beside it, another lane from `below`; rules.test.ts plays the same.
@Test func whatComesToALanesEndIsInTheLane() throws {
  for c in try JSONDecoder().decode([AtEnd].self, from: fixture("lane-end.json")) {
    let ids = c.drop?.ids ?? []
    var b = board(c.cards.map { card($0, ids.contains($0) ? 600 : 24, $1[0]) }, [lane("l", 0, 0, 288, c.lane)] + (c.below.map { [lane("m", 0, $0, 288, 480)] } ?? []))
    let height: HeightOf = { c.cards[$0]?[1] ?? 48 }
    if let y = c.click {
      let id = b.addCard(x: 24, y: y)
      b.cards[b.cardIndex(id)!].id = "new"
    }
    if let drop = c.drop {
      let room = Room(base: b.layout(excluding: Set(ids)), heightOf: height)
      b.moveCards(drag(b, ids).origins, dx: -576, dy: drop.y, room: room)
      b.land(Set(ids), room: room)
    }
    for again in ["here", "on the other device"] {
      b.gravity(height)
      var got = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, $0.y) })
      got["lane"] = b.lanes[0].h
      #expect(got == c.want, "\(c.name), \(again)")
    }
  }
}

struct NewCard: Decodable {
  var name: String, lanes: [[Double]], cards: [Double]?, loose: [[Double]]?, click: [Double], want: [Double]
}

/// Lanes 720 high, from the top unless they say, cards at x 24; rules.test.ts plays the same.
@Test func aNewCardGoesFullyInsideTheLaneItIsMadeIn() throws {
  for c in try JSONDecoder().decode([NewCard].self, from: fixture("new-card.json")) {
    let loose = (c.loose ?? []).enumerated().map { card("f\($0)", $1[0], $1[1]) }
    var b = board((c.cards ?? []).map { card("\($0)", 24, $0) } + loose, c.lanes.map { lane("l\($0[0])", $0[0], $0.count > 2 ? $0[2] : 0, $0[1]) })
    let id = b.addCard(x: c.click[0], y: c.click[1])
    b.gravity(h48)
    #expect([b.card(id)!.x, b.card(id)!.y] == c.want, "\(c.name)")
  }
}

struct BesideCase: Decodable {
  struct Theirs: Decodable { var cards: [[Double]]?, lanes: [[Double]]? }
  var name: String, lanes: [[Double]], cards: [Double]?, theirs: Theirs, click: [Double], want: [Double], others: [Double]?
}

/// As new-card.json, with what another has not finished; rules.test.ts plays the same.
@Test func aNewCardKeepsClearOfWhatAnotherIsWriting() throws {
  for c in try JSONDecoder().decode([BesideCase].self, from: fixture("beside.json")) {
    func lanes(_ ls: [[Double]]?, _ of: String) -> [Lane] { (ls ?? []).map { lane("\(of)\($0[0])", $0[0], 0, $0[1]) } }
    var b = board((c.cards ?? []).map { card("\($0)", 24, $0) }, lanes(c.lanes, "l"))
    let theirs = c.theirs.cards ?? []
    let shown = board(b.cards + theirs.enumerated().map { card("t\($0)", $1[0], $1[1]) }, b.lanes + lanes(c.theirs.lanes, "t"))
    let by = Beside(shown, over: b) { theirs[Int($0.dropFirst())!][2] }
    let id = b.placeCard(x: c.click[0], y: c.click[1], heightOf: h48, beside: by)
    for again in ["made", "stacked again"] {
      #expect([b.card(id)!.x, b.card(id)!.y] == c.want, "\(c.name), \(again)")
      #expect(b.cards.filter { $0.id != id }.map(\.y) == c.others ?? c.cards ?? [], "\(c.name), \(again)")
      b.gravity(h48, beside: by)
    }
    #expect(b.lanes.count == c.lanes.count)
  }
}

@Test func aHeldCardKeepsAPlaceFreeByItsCentreAndLandsThere() {
  var b = stackBoard()
  let d = drag(b, ["d"])
  b.moveCards(d.origins, dx: -576, dy: 48, room: d.room)
  #expect(ys(b, "a", "d", "b") == [72, 120, 216])
  b.land(["d"], room: d.room)
  #expect(ys(b, "a", "d", "b") == [72, 144, 216])
}

@Test func draggingAwayGivesCardsBackTheirPlaces() {
  var b = stackBoard()
  let d = drag(b, ["d"])
  b.moveCards(d.origins, dx: -576, dy: 0, room: d.room)
  #expect(ys(b, "a", "b") == [144, 216])
  b.moveCards(d.origins, dx: 0, dy: 0, room: d.room)
  #expect(ys(b, "a", "b") == [72, 144])
}

@Test func takingACardOutOfAStackClosesTheGap() {
  var b = board([card("a", 24, 72), card("b", 24, 144), card("c", 24, 216)], [lane("l", 0, 0)])
  let d = drag(b, ["b"])
  b.moveCards(d.origins, dx: 576, dy: 0, room: d.room)
  #expect(ys(b, "a", "c") == [72, 144])
}

@Test func heldCardsAreOrderedAsABlockByTheirTopCard() {
  var b = board([card("a", 24, 72), card("p", 600, 72), card("q", 600, 144)], [lane("l", 0, 0)])
  let d = drag(b, ["p", "q"])
  b.moveCards(d.origins, dx: -576, dy: 0, room: d.room)
  b.land(["p", "q"], room: d.room)
  #expect(ys(b, "p", "q", "a") == [72, 144, 216])
}

@Test func gravityFloatsLaneCardsUpTheirOwnColumnAndLeavesTheCanvasAlone() {
  var b = board(
    [card("a", 24, 72), card("b", 24, 360), card("side", 288, 240), card("free", 720, 360)],
    [lane("l", 0, 0, 576, 480)]
  )
  b.gravity(h48)
  #expect(ys(b, "a", "b", "side", "free") == [72, 144, 72, 360])
}

@Test func aLaneGrowsToFitItsStackAndShrinksBack() {
  var b = stackBoard(240)
  let d = drag(b, ["d"])
  b.moveCards(d.origins, dx: -576, dy: 0, room: d.room)
  #expect(b.lane("l")!.h == 288)
  b.moveCards(d.origins, dx: 0, dy: 0, room: d.room)
  #expect(b.lane("l")!.h == 240)
}

@Test func pileTakesALaneCardAndThoseBelowItInItsColumn() {
  let b = board(
    [card("a", 24, 72), card("b", 24, 144), card("side", 288, 144), card("c", 24, 240), card("free", 24, 840)],
    [lane("l", 0, 0, 576, 480)]
  )
  #expect(b.pile("b", heightOf: h48) == ["b", "c"])
  #expect(b.pile("free", heightOf: h48) == ["free"])
}

@Test func aCardDroppedInALaneLandsCentredInIt() {
  var b = stackBoard()
  let d = drag(b, ["d"])
  b.moveCards(d.origins, dx: -528, dy: 0, room: d.room)
  b.land(["d"], room: d.room)
  #expect(b.card("d")!.x == 120)
}

@Test func aCardDroppedInAWideLaneLandsCentredInTheColumnUnderIt() {
  var b = board([card("d", 600, 72)], [lane("l", 0, 0, 576, 480)])
  let d = drag(b, ["d"])
  b.moveCards(d.origins, dx: -264, dy: 0, room: d.room)
  b.land(["d"], room: d.room)
  #expect(b.card("d")!.x == 312)
}

@Test func aLaneOffTheOriginCentresACardInTheColumnUnderItsCentreOrInTheLaneWhenWider() {
  let l = lane("l", 48, 0, 768)
  #expect(l.column(for: Rect(x: 278, y: 0, w: 240, h: 48)) == 120)
  #expect(l.column(for: Rect(x: 548, y: 0, w: 240, h: 48)) == 504)
  #expect(l.column(for: Rect(x: 548, y: 0, w: 384, h: 48)) == 432)
  #expect(l.column(for: Rect(x: 548, y: 0, w: 500, h: 48)) == 182)
}

@Test func aLaneOffTheOriginGrowsToFitItsStackFromItsOwnTop() {
  var b = board([card("a", 24, 168)], [lane("l", 0, 96, 288, 96)])
  b.gravity(h48)
  #expect(b.lane("l")!.h == 144)
}

@Test func aPileHasNoCardLevelWithItsTop() {
  let b = board([card("a", 24, 72), card("b", 48, 72), card("c", 24, 144)], [lane("l", 0, 0, 288)])
  #expect(b.pile("a", heightOf: h48) == ["a", "c"])
}
