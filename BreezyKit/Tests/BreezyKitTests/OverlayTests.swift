import Foundation
import Testing
@testable import BreezyKit

@Test func liveFieldsAreWhatAGestureChangedOfItsItems() {
  let start = board([card("a", 0, 0, "x"), card("b", 0, 96)], [lane("l", 0, 0)])
  var now = start
  now.cards[0].x = 48
  now.cards[0].text = "typed"
  now.cards[1].x = 480
  now.lanes[0].w = 720
  now.cards.append(card("n", 24, 24, "new"))
  let f = Records.liveFields(from: start, to: now, ids: ["a", "l", "n"], board: "B")
  #expect(f["a"] == ["pos": .array([.number(48), .number(0)]), "text": .string("typed")])
  #expect(f["b"] == nil)
  #expect(f["l"] == ["size": .array([.number(720), .number(720)])])
  #expect(f["n"]?["kind"] == .string("card"))
  #expect(f["n"]?["text"] == .string("new"))
  #expect(f["n"]?["order"] == nil)
}

@Test func startPositionsAreWhereTheHeldCardsAndLanesWereWhenTheGestureBegan() {
  let start = board([card("a", 1, 2), card("b", 3, 4)], [lane("l", 5, 6)])
  #expect(Records.startPositions(start, ids: ["a", "l", "new"]) == ["a": [1, 2], "l": [5, 6]])
}

@Test func anOverlayIsDrawnOverTheBoard() {
  let b = board([card("a", 0, 0, "x")], [lane("l", 0, 0)])
  let shown = b.overlaid([
    "a": ["pos": .array([.number(48), .number(24)]), "text": .string("typed"), "notes": .string(""), "color": .number(3)],
    "l": ["pos": .array([.number(10), .number(20)]), "size": .array([.number(500), .number(600)]), "title": .string("Now")],
    "n": ["kind": .string("card"), "pos": .array([.number(1), .number(2)]), "w": .number(240), "text": .string("new"),
          "notes": .string(""), "color": .number(1)],
    "gone": ["pos": .array([.number(1), .number(2)])],
  ])
  #expect(shown.card("a") == Card(id: "a", x: 48, y: 24, text: "typed", color: 3))
  #expect(shown.lane("l") == Lane(id: "l", x: 10, y: 20, w: 500, h: 600, title: "Now"))
  #expect(shown.card("n")?.text == "new")
  #expect(shown.cards.count == 2 && shown.lanes.count == 1)
  #expect(b.overlaid([:]) == b)
}

@Test func aDeletedItemGoesAsGoneAndAnOverlayTakesItOffTheBoardAndPutsANewLaneOnIt() {
  let start = board([card("a", 0, 0), card("b", 0, 96)], [lane("l", 0, 0)])
  let now = board([start.cards[0]], [])
  #expect(Records.liveFields(from: start, to: now, ids: ["a", "b", "l"], board: "B") == ["b": ["gone": .bool(true)], "l": ["gone": .bool(true)]])
  let shown = start.overlaid([
    "b": ["gone": .bool(true)],
    "m": ["kind": .string("lane"), "pos": .array([.number(24), .number(48)]), "size": .array([.number(480), .number(240)]), "title": .string("New")],
  ])
  #expect(shown.cards.map(\.id) == ["a"])
  #expect(shown.lanes == [start.lanes[0], Lane(id: "m", x: 24, y: 48, w: 480, h: 240, title: "New")])
}

@Test func theCardsAnothersLaneTakesAlongMovedOrByItsCornerAreNotInThatOnesHand() {
  let b = board([card("a", 24, 72)], [lane("l", 0, 0)])
  let pos = { (x: Double, y: Double) in JSONValue.array([.number(x), .number(y)]) }
  let tall = { (o: [String: LiveFields]) in b.tall(o) { _ in 48 }.keys.sorted() }
  #expect(tall(["a": ["pos": pos(48, 72)]]) == ["a"])
  #expect(tall(["l": ["pos": pos(24, 0)], "a": ["pos": pos(48, 72)]]) == [])
  #expect(tall(["l": ["size": pos(528, 720)], "a": ["pos": pos(48, 72)]]) == [])
  // one written in still is
  #expect(tall(["l": ["size": pos(528, 720)], "a": ["pos": pos(48, 72), "text": .string("typed")]]) == ["a"])
}

@Test func heldItemsGoWhereTheyFloatOffTheGrid() {
  let b = board([card("a", 48, 24), card("b", 0, 0), card("c", 96, 0)], [lane("l", 0, 0)])
  let pos = { (x: Double, y: Double) in JSONValue.array([.number(x), .number(y)]) }
  let items: [String: LiveFields] = ["a": ["pos": pos(48, 24)], "c": ["color": .number(2)]]
  let moved = Records.floated(items, board: b, held: ["a", "b"], by: .moved(5, -3))
  #expect(moved["a"] == ["pos": pos(53, 21)])
  #expect(moved["b"] == ["pos": pos(5, -3)])
  #expect(moved["c"] == items["c"])
  #expect(Records.floated(items, board: b, held: ["b"], by: .moved(0, 0))["b"] == nil)
  let resized = Records.floated([:], board: b, held: ["l"], by: .resized(7, 9))
  #expect(resized["l"] == ["size": pos(487, 729)])
  // a lane's corner alone: the cards held with it are given no size
  #expect(Records.floated(["a": ["pos": pos(48, 24)]], board: b, held: ["l", "a"], by: .resized(7, 9)) == ["a": ["pos": pos(48, 24)], "l": ["size": pos(487, 729)]])
  #expect(Records.floated(items, board: b, held: ["a"], by: nil) == items)
}

@Test func anOverlayTakesAGoneLaneOffTheBoardAndAddsNoKnownItemAgain() {
  let b = board([card("a", 0, 0)], [lane("l", 0, 0), lane("k", 600, 0)])
  let shown = b.overlaid(["l": ["gone": .bool(true)], "a": ["kind": .string("card"), "text": .string("typed")]])
  #expect(shown.lanes.map(\.id) == ["k"])
  #expect(shown.cards.map(\.id) == ["a"])
}
