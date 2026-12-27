import Foundation
import Testing
@testable import BreezyKit

@MainActor private func opened(_ contents: Board) -> (Store, String, BoardModel, BoardBinding) {
  let store = Store()
  let id = store.createBoard(title: "B", contents: contents)
  settle(store)
  let model = BoardModel(board: store.board(id))
  return (store, id, model, BoardBinding(id: id, model: model, store: store))
}

@MainActor @Test func aMergeDuringAGestureWaitsAndKeepsTheTypedText() async throws {
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  model.begin()
  model.update { $0.setText("a", "typed") }
  store.merge([Incoming(id: "n", version: 2, record: Records.card(card("n", 0, 96, "new"), board: id, order: "z"))])
  binding.pull()
  #expect(model.board.card("n") == nil)
  model.end("Edit Card")
  try await eventually { model.board.card("n")?.text == "new" }
  #expect(model.board.card("a")?.text == "typed")
  #expect(store.board(id).card("a")?.text == "typed")
  #expect(model.undoManager.undoActionName == "Edit Card")
}

/// What a board shows of each card, a copy's id aside.
private func shown(_ b: Board, _ id: String = "a") -> [String] {
  b.cards.map { "\($0.id == id ? id : "copy") \($0.text)|\($0.notes ?? "") \(Int($0.x)) \(Int($0.y))" }.sorted()
}

/// A board of card a, reading x, and b, with a open for typing until the binding ends the edit. As
/// web/test/binding.test.ts, whose cases the next tests mirror.
@MainActor private final class Editing {
  let store: Store, id: String, model: BoardModel, binding: BoardBinding
  var open: String?
  /// Whether the edit's end told of a copy.
  var kept: Bool?

  init(_ contents: Board = board([card("a", 0, 0, "x")]), edit: String = "a") {
    (store, id, model, binding) = opened(contents)
    open = edit
    binding.editing = { [unowned self] in open }
    binding.blocked = { [unowned self] b, copy in
      open = nil
      kept = copy
      model.cancel(to: b)
    }
    model.begin()
  }

  func type(_ text: String) { model.update { $0.setText("a", text) } }

  /// Another device's `text` in card a, or its deletion.
  func theirs(_ text: String?) {
    var r = store.state.records["a"]!.base!
    r["text"] = text.map { .string($0) }
    store.merge([Incoming(id: "a", version: 2, record: text == nil ? .marker("card") : r)])
  }
}

@MainActor @Test(arguments: [false, true], [false, true])
func theEditOfACardAnotherDeviceChangedOrDeletedMeanwhileEndsWhatWasTypedInOneCopy(deleted: Bool, typed: Bool) {
  let e = Editing()
  if typed { e.type("x mine") }
  e.binding.flush()
  e.theirs(deleted ? nil : "x theirs")
  e.binding.pull()
  let expected = (deleted ? [] : ["a x theirs| 0 0"]) + (typed ? ["copy x mine| \(deleted ? 0 : 264) 0"] : [])
  #expect(e.open == nil)
  #expect(e.kept == typed)
  #expect(!e.model.undoManager.canUndo)
  #expect(shown(e.model.board) == expected)
  #expect(shown(e.store.board(e.id)) == expected)
}

@MainActor @Test(arguments: [[], ["x mine"], ["x mi", "x mine"]], [false, true])
func theEditOfACardAnotherDeviceHoldsEndsWhatWasTypedInOneCopy(typed: [String], flushed: Bool) {
  let e = Editing()
  for text in typed {
    e.type(text)
    if flushed { e.binding.flush() }
    e.binding.taken = { ["a"] }
  }
  e.binding.taken = { ["a"] }
  e.binding.held()
  e.binding.flush()
  let expected = ["a x| 0 0"] + (typed.isEmpty ? [] : ["copy x mine| 264 0"])
  #expect(e.open == nil)
  #expect(e.kept == !typed.isEmpty)
  #expect(shown(e.model.board) == expected)
  #expect(shown(e.store.board(e.id)) == expected)
  #expect(!e.store.pending.contains { $0.id == "a" }, "nothing to push over theirs")
}

@MainActor @Test func aNewCardPushedAsItWasTypedIntoThenTakenByAnotherDeviceKeepsWhatWasTypedOnInACopy() {
  // #516, 1
  let (store, id, model, binding) = opened(board([]))
  model.begin()
  model.update { $0.cards.append(card("n", 0, 0, "n")) }
  binding.editing = { "n" }
  binding.blocked = { b, _ in model.cancel(to: b) }
  binding.flush()
  settle(store, version: 2)
  model.update { $0.setText("n", "n, typed on") }
  binding.taken = { ["n"] }
  binding.held()
  binding.flush()
  for b in [store.board(id), model.board] { #expect(shown(b, "n") == ["copy n, typed on| 264 0", "n n| 0 0"]) }
}

@MainActor @Test func undoAndRedoLeaveACardSomeoneElseHoldsAsItIsInTheStoreAndOnTheBoard() {
  // #516, 2
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  model.perform("Edit Card") { $0.setText("a", "x mine") }
  binding.flush()
  binding.taken = { ["a"] }
  for step in [model.undoManager.undo, model.undoManager.redo] {
    step()
    binding.flush()
    for b in [store.board(id), model.board] { #expect(shown(b) == ["a x mine| 0 0"]) }
  }
}

@MainActor @Test func bothSidesTypedWhileAnotherDeviceChangedTheFrontAndHoldsTheCardAreKeptInOneCopy() {
  let e = Editing()
  e.type("x mine")
  e.model.update { $0.setNotes("a", "mine") }
  e.binding.flush()
  e.binding.taken = { ["a"] }
  e.theirs("x theirs")
  e.binding.pull()
  for b in [e.store.board(e.id), e.model.board] { #expect(shown(b) == ["a x theirs| 0 0", "copy x mine|mine 264 0"]) }
}

@MainActor @Test func thePushOfACardSetAsideItsAnswerLostIsNotTakenBackOnceTheServerNamesIt() {
  let e = Editing()
  e.type("x mi")
  e.binding.flush()
  let sent = e.store.state.records["a"]!.current
  e.store.sending(["a": sent])
  e.type("x mine")
  e.binding.taken = { ["a"] }
  e.binding.held()
  e.store.merge([Incoming(id: "a", version: 2, record: sent)])
  #expect(shown(e.store.board(e.id)) == ["a x mi| 0 0", "copy x mine| 264 0"])
  #expect(!e.store.pending.contains { $0.id == "a" })
}

@MainActor @Test func anEditGoesOnWhileOthersChangeOtherCardsOrWhereItsOwnStands() {
  let e = Editing(board([card("a", 0, 0, "x"), card("b", 0, 400)]))
  e.type("x mine")
  e.binding.flush()
  e.binding.taken = { ["b"] }
  e.binding.held()
  var a = e.store.state.records["a"]!.base!, b = e.store.state.records["b"]!.current
  a["color"] = .number(3)
  b["text"] = .string("theirs")
  e.store.merge([Incoming(id: "a", version: 2, record: a), Incoming(id: "b", version: 3, record: b)])
  e.binding.pull()
  #expect(e.open == "a")
  e.type("x mine, typed on")
  e.model.end("Edit Card")
  e.binding.flush()
  let now = e.store.board(e.id)
  #expect(now.card("a")?.text == "x mine, typed on" && now.card("a")?.color == 3 && now.card("b")?.text == "theirs")
}

@MainActor @Test func editsFlushOnceAfterAPauseAndAgainAfterTheNextPause() {
  let store = Store()
  let id = store.createBoard(title: "B", contents: board([card("a", 0, 0)]))
  settle(store)
  let model = BoardModel(board: store.board(id))
  var due: [(TimeInterval, @MainActor () -> Void)] = []
  let binding = BoardBinding(id: id, model: model, store: store, schedule: { due.append(($0, $1)) })
  model.perform("Move") { $0.cards[0].x = 48 }
  model.perform("Move") { $0.cards[0].x = 96 }
  #expect(due.map(\.0) == [0.3])
  due.removeFirst().1()
  #expect(store.board(id).card("a")?.x == 96)
  model.perform("Move") { $0.cards[0].x = 144 }
  #expect(due.map(\.0) == [0.3])
  due.removeFirst().1()
  #expect(store.board(id).card("a")?.x == 144)
  withExtendedLifetime(binding) {}
}

@MainActor @Test func aFlushTellsWhetherItWroteAnything() {
  let (_, _, model, binding) = opened(board([card("a", 0, 0), card("b", 0, 96)]))
  #expect(!binding.flush())
  binding.taken = { ["b"] }
  model.perform("Move") { $0.cards[1].x = 48 }
  #expect(!binding.flush())
  model.perform("Move") { $0.cards[0].x = 48 }
  #expect(binding.flush())
}

@MainActor @Test func aGestureEndPullsOnlyWhenAPullWaitedForIt() async throws {
  let (store, id, model, binding) = opened(board([card("a", 0, 0)]))
  binding.pull()
  store.merge([Incoming(id: "n", version: 2, record: Records.card(card("n", 0, 96, "new"), board: id, order: "z"))])
  model.begin()
  model.update { $0.setText("a", "typed") }
  model.end("Edit Card")
  try await Task.sleep(for: .milliseconds(50))
  #expect(model.board.card("n") == nil)
}

@MainActor @Test func restackingAMergeIsShownButNotWritten() {
  let (store, id, model, binding) = opened(board([card("a", 0, 0)]))
  binding.restack = { b in for i in b.cards.indices { b.cards[i].y += 24 } }
  var r = store.state.records["a"]!.current
  r["color"] = .number(3)
  store.merge([Incoming(id: "a", version: 2, record: r)])
  binding.pull()
  #expect(model.board.card("a")?.y == 24)
  #expect(model.board.card("a")?.color == 3)
  binding.flush()
  #expect(store.board(id).card("a")?.y == 0)
  #expect(store.pending.isEmpty)
}

@MainActor @Test func localEditsReachTheStoreFieldByField() {
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  var r = store.state.records["a"]!.current
  r["text"] = .string("theirs")
  store.merge([Incoming(id: "a", version: 2, record: r)])
  model.perform("Colour") { $0.setColor(["a"], 3) }
  binding.flush()
  let c = store.board(id).card("a")!
  #expect(c.text == "theirs" && c.color == 3)
}

@MainActor @Test func changesToItemsOthersHoldAreNotWritten() {
  let (store, id, model, binding) = opened(board([card("a", 0, 0), card("b", 0, 96)]))
  binding.taken = { ["b"] }
  model.perform("Move") {
    $0.cards[0].x = 48
    $0.cards[1].x = 480
  }
  binding.flush()
  #expect(store.board(id).card("a")?.x == 48)
  #expect(store.board(id).card("b")?.x == 0)
}

@MainActor @Test func theBindingTellsOfEditsAndOfGestureEnds() async throws {
  let (_, _, model, binding) = opened(board([card("a", 0, 0)]))
  var edits = 0, ends = 0
  binding.afterEdit = { edits += 1 }
  binding.afterGesture = { ends += 1 }
  model.begin()
  model.update { $0.setText("a", "y") }
  model.end("Edit Card")
  try await eventually { ends >= 1 }
  #expect(edits == 1)
  #expect(ends == 1)
}

@MainActor @Test func aGestureEndingAsItsBindingGoesIsStillTold() async throws {
  var (_, _, model, binding): (Store, String, BoardModel, BoardBinding?) = opened(board([card("a", 0, 0)]))
  var ends = 0
  binding?.afterGesture = { ends += 1 }
  model.begin()
  model.update { $0.setText("a", "y") }
  model.end("Edit Card")
  binding = nil
  try await eventually { ends >= 1 }
  #expect(ends == 1)
}

@MainActor @Test func undoingADeleteBringsTheCardBackToTheStoreToBePushed() {
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  model.perform("Delete") { $0.remove(["a"]) }
  binding.flush()
  #expect(store.board(id).cards.isEmpty)
  // the delete went to the server
  settle(store, version: 2)
  model.undoManager.undo()
  binding.flush()
  #expect(store.board(id).cards.map(\.text) == ["x"])
  #expect(store.pending.map(\.id) == ["a"])
}

@MainActor @Test func anEditToACardDeletedElsewhereDoesNotBringItBack() {
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  store.merge([Incoming(id: "a", version: 2, record: .marker("card"))])
  model.perform("Colour") { $0.setColor(["a"], 3) }
  binding.flush()
  #expect(store.board(id).cards.isEmpty)
}

@MainActor @Test func undoingADeleteOnABoardDeletedSinceBringsNothingBack() {
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  model.perform("Delete") { $0.remove(["a"]) }
  binding.flush()
  store.deleteBoard(id)
  model.undoManager.undo()
  binding.flush()
  #expect(store.state.records["a"]?.current.deleted == true)
}

/// Lane "l" of three cards, one line each, open here, with the places merges leave: other devices lengthened "a" to
/// three lines and "b" to two, both offline, so "c" has room for only one of them.
@MainActor private final class Merged {
  let store = Store(), id: String
  private(set) var model: BoardModel, binding: BoardBinding

  init() {
    id = store.createBoard(title: "B", contents: Board(
      cards: [card("a", 24, 72, "x"), card("b", 24, 144, "x"), card("c", 24, 216, "x")], lanes: [Lane(id: "l", x: 0, y: 0, w: 288, h: 480)]))
    settle(store)
    model = BoardModel(board: store.board(id))
    binding = BoardBinding(id: id, model: model, store: store)
    binding.restack = Self.restack
    store.merge([theirs("a", 2, ["text": .string("1\n2\n3")]), theirs("b", 3, ["text": .string("1\n2"), "pos": Records.pair(24, 192)]),
                 theirs("c", 4, ["pos": Records.pair(24, 240)])])
    binding.pull()
    #expect(places(model.board) == ["a 24 72–168", "b 24 192–264", "c 24 288–336"])
    #expect(places(store.board(id))[2] == "c 24 240–288")
  }

  private static func height(_ c: Card) -> Double { Double(24 * (1 + c.text.split(separator: "\n").count)) }
  private static func restack(_ b: inout Board) {
    let heights = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, height($0)) })
    b.gravity { heights[$0]! }
  }

  func theirs(_ i: String, _ version: Int, _ fields: [String: JSONValue]) -> Incoming {
    var r = store.state.records[i]!.current
    for (k, v) in fields { r[k] = v }
    return Incoming(id: i, version: version, record: r)
  }

  func places(_ b: Board) -> [String] { b.cards.map { "\($0.id) \(Int($0.x)) \(Int($0.y))–\(Int($0.y + Self.height($0)))" } }

  /// The board closed and opened again.
  func reopen() {
    var b = store.board(id)
    Self.restack(&b)
    model = BoardModel(board: b)
    binding = BoardBinding(id: id, model: model, store: store)
    binding.restack = Self.restack
  }
}

@MainActor @Test(arguments: [false, true], [false, true])
func cardsStayWhereALaneStackedThemOnceItNoLongerDoesOnEveryDevice(deleted: Bool, reopened: Bool) {
  let d = Merged()
  if reopened { d.reopen() }
  let shown = d.places(d.model.board)
  d.model.perform("Lane") { b in if deleted { b.lanes = [] } else { b.lanes[0].h = 240 } }
  d.binding.flush()
  #expect(d.places(d.model.board) == shown)
  #expect(d.places(d.store.board(d.id)) == shown)
  d.reopen()
  #expect(d.places(d.model.board) == shown)
}

@MainActor @Test func aChangeToALaneThatStillStacksItsCardsWritesNoneOfTheirPlaces() {
  let d = Merged()
  d.model.perform("Resize Lane") { $0.lanes[0].h = 720 }
  d.binding.flush()
  #expect(d.store.pending.map(\.id) == ["l"])
}

@MainActor @Test func aCardAnotherDeviceMovedWhileItsLaneWasMadeTooShortForItHereGoesWhereThatOnePutIt() {
  let d = Merged()
  d.model.begin()
  d.store.merge([d.theirs("c", 5, ["pos": Records.pair(960, 0)])])
  d.binding.pull()
  d.model.update { $0.lanes[0].h = 240 }
  d.model.end("Resize Lane")
  d.binding.pull()
  #expect(d.store.board(d.id).card("c")?.x == 960)
  #expect(d.model.board.card("c")?.x == 960)
}

/// Lane "l" of a stack of cards, open here; `theirs` merges what another device wrote.
@MainActor private final class Shared {
  let store = Store(), id: String, model: BoardModel, binding: BoardBinding
  private var version = 1

  init(_ cards: [Card]) {
    id = store.createBoard(title: "B", contents: Board(cards: cards, lanes: [Lane(id: "l", x: 0, y: 0, w: 288, h: 720)]))
    settle(store)
    model = BoardModel(board: store.board(id))
    binding = BoardBinding(id: id, model: model, store: store)
    binding.restack = Self.restack
  }

  private static func restack(_ b: inout Board) {
    let heights = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, Double(24 * (1 + $0.text.components(separatedBy: "\n").count))) })
    b.gravity { heights[$0]! }
  }

  func theirs(_ cards: Card...) {
    binding.flush()
    settle(store)
    store.merge(cards.map { c in
      version += 1
      var r = Records.card(c, board: id, order: "z")
      if let order = store.state.records[c.id]?.current["order"] { r["order"] = order }
      return Incoming(id: c.id, version: version, record: r)
    })
    binding.pull()
  }

  /// What this device shows, once written the same as what another one stacks from the store.
  func shown() -> [String] {
    binding.flush()
    var other = store.board(id)
    Self.restack(&other)
    #expect(places(model.board) == places(other), "here against the other device")
    return places(model.board)
  }

  private func places(_ b: Board) -> [String] { b.cards.map { "\($0.id) \(Int($0.x)) \(Int($0.y))" }.sorted() }
}

private func put(_ b: inout Board, _ id: String, _ x: Double, _ y: Double) {
  let i = b.cards.firstIndex { $0.id == id }!
  (b.cards[i].x, b.cards[i].y) = (x, y)
}

@MainActor @Test func anUndoOrRedoInALaneClosesUpAroundTheCardAnotherDeviceMadeThere() {
  let d = Shared([card("a", 24, 72, "x"), card("m", 480, 0, "1\n2\n3")])
  d.model.perform("Move") { put(&$0, "m", 24, 144) }
  d.theirs(card("n", 24, 264, "x"))
  d.model.undoManager.undo()
  #expect(d.shown() == ["a 24 72", "m 480 0", "n 24 144"])
  d.model.undoManager.redo()
  #expect(d.shown() == ["a 24 72", "m 24 144", "n 24 264"])
}

@MainActor @Test(arguments: [false, true])
func anUndoTakesBackACardOrItsMoveThatOnlyTheLanesStackingHasPushedOnSince(moved: Bool) {
  let d = Shared([card("a", 24, 72, "x")] + (moved ? [card("m", 480, 0, "x")] : []))
  d.model.perform("Change") { if moved { put(&$0, "m", 24, 144) } else { $0.cards.append(card("m", 24, 144, "x")) } }
  d.theirs(card("a", 24, 72, "x\ny"))
  #expect(d.shown() == ["a 24 72", "m 24 168"])
  d.model.undoManager.undo()
  #expect(d.shown() == ["a 24 72"] + (moved ? ["m 480 0"] : []))
  d.model.undoManager.redo()
  #expect(d.shown() == ["a 24 72", "m 24 168"])
}

@MainActor @Test func anUndoOfANewOrderInALaneKeepsToItThoughAnotherDeviceHasPushedTheCardsFarDown() {
  let d = Shared([card("a", 24, 72, "x"), card("b", 24, 144, "x"), card("c", 24, 216, "x")])
  d.model.perform("Move") {
    put(&$0, "b", 24, 216)
    put(&$0, "c", 24, 144)
  }
  d.theirs(card("a", 24, 72, "x" + String(repeating: "\n", count: 12)), card("c", 24, 432, "x"), card("b", 24, 504, "x"))
  #expect(d.shown() == ["a 24 72", "b 24 504", "c 24 432"])
  d.model.undoManager.undo()
  #expect(d.shown() == ["a 24 72", "b 24 432", "c 24 504"])
}

@MainActor @Test(arguments: [(24.0, 60.0, ["a 24 72"]), (480.0, 96.0, ["a 24 72", "m 480 96"])])
func anUndoOfANewCardTakesItAwayThoughAnotherDeviceMovedItInItsLaneAndLeavesItWhereThatTookItOut(x: Double, y: Double, want: [String]) {
  let d = Shared([card("a", 24, 72, "x")])
  d.model.perform("New Card") { $0.cards.append(card("m", 24, 144, "x")) }
  d.theirs(card("m", x, y, "x"))
  d.model.undoManager.undo()
  #expect(d.shown() == want)
}

@MainActor @Test func anUndoWithNothingChangedSincePutsTheBoardBackAsItWasALooseCardInALaneToo() {
  let d = Shared([card("a", 24, 72, "x"), card("b", 24, 240, "x")])
  let was = d.model.board
  d.model.perform("Colour") { $0.setColor(["a"], 3) }
  d.model.undoManager.undo()
  #expect(d.model.board == was)
}

/// Card q was typed in on the other device while x above it was taken out of the lane here, so its new place is not stored.
@MainActor private func stale() -> Shared {
  let d = Shared([card("x", 24, 72, "1\n2\n3"), card("y", 24, 192, "x"), card("q", 24, 264, "x"), card("new", 860, 72, "x")])
  d.binding.taken = { ["q"] }
  d.model.perform("Move") { b in
    put(&b, "x", 640, 72)
    d.binding.restack?(&b)
  }
  #expect(d.shown() == ["new 860 72", "q 24 144", "x 640 72", "y 24 72"])
  #expect(d.store.board(d.id).card("q")?.y == 264, "not written while someone else has the card")
  d.binding.taken = { [] }
  settle(d.store)
  return d
}

@MainActor @Test func aCardDroppedUnderOneWhosePlaceInTheLaneWasNeverStoredLiesThereOnTheOtherDeviceToo() {
  let d = stale()
  d.model.perform("Move") { b in
    put(&b, "new", 24, 216)
    d.binding.restack?(&b)
  }
  #expect(d.shown() == ["new 24 216", "q 24 144", "x 640 72", "y 24 72"])
  #expect(d.store.pending.map(\.id).sorted() == ["new", "q"], "and nothing else is written")
}

@MainActor @Test func aChangeThatLeavesALanesOrderAloneWritesNoPlaceThatWasNeverStored() {
  let d = stale()
  d.model.perform("Colour") { $0.setColor(["y"], 3) }
  _ = d.shown()
  d.binding.pull()
  #expect(d.store.pending.map(\.id) == ["y"])
}

/// One of the two devices of `Loose`.
@MainActor private final class Writer {
  let store: Store, id: String, model: BoardModel, binding: BoardBinding
  var open: String?

  init(_ store: Store, _ id: String) {
    (self.store, self.id) = (store, id)
    model = BoardModel(board: store.board(id))
    binding = BoardBinding(id: id, model: model, store: store)
    binding.restack = Self.restack
    binding.editing = { [unowned self] in open }
  }

  static func restack(_ b: inout Board) {
    let heights = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, Double(24 * (1 + $0.text.components(separatedBy: "\n").count))) })
    b.gravity { heights[$0]! }
  }

  func begin(_ card: String) {
    model.begin()
    open = card
  }

  /// A new card at the lane's end, open for typing.
  func make(_ card: Card) {
    model.begin()
    model.update { $0.cards.append(card) }
    open = card.id
  }

  /// Types, which is written at once.
  func type(_ text: String) {
    model.update { b in
      b.setText(open!, text)
      Self.restack(&b)
    }
    binding.flush()
  }

  func end() {
    open = nil
    model.end("Edit Card")
    binding.flush()
  }

  /// The lane's cards from its top, as shown here and as the board opened again shows them.
  var orders: [String] {
    var again = store.board(id)
    Self.restack(&again)
    return [model.board, again].map { $0.cards.sorted { $0.y < $1.y }.map(\.id).joined() }
  }
}

/// Two devices on lane "l" of a, two lines high, b and c. The second typed in c while the first deleted a, so that c is
/// drawn right below b on both and stored where a pushed it. As web/test/binding.test.ts.
@MainActor private final class Loose {
  let x: Writer, y: Writer
  private var version = 1

  init() {
    let store = Store(), other = Store()
    let id = store.createBoard(title: "B", contents: board([card("a", 24, 72, "1\n2"), card("b", 24, 168, "x"), card("c", 24, 240, "x")], [lane("l", 0, 0, 288, 720)]))
    settle(store)
    other.merge(store.state.records.map { Incoming(id: $0.key, version: 1, record: $0.value.current) })
    (x, y) = (Writer(store, id), Writer(other, id))
    x.binding.taken = { [unowned y] in Set([y.open].compactMap { $0 }) }
    y.binding.taken = { [unowned x] in Set([x.open].compactMap { $0 }) }
    y.begin("c")
    y.type("typed")
    sync()
    x.model.perform("Delete") { b in
      b.remove(["a"])
      Writer.restack(&b)
    }
    x.binding.flush()
    sync()
    y.end()
    #expect(sync() == [], "an edit of a card made before writes no places at its end")
    for d in [x, y] { #expect([d.model.board.card("c")?.y, d.store.board(id).card("c")?.y] == [144, 240], "drawn and stored") }
  }

  /// What each writes goes to the other; → the ids written.
  @discardableResult func sync() -> [String] {
    [(x, y), (y, x)].flatMap { from, to in
      let sent = from.store.pending
      for p in sent {
        version += 1
        from.store.accepted(p.id, version: version, record: p.record)
        to.store.merge([Incoming(id: p.id, version: version, record: p.record)])
      }
      if !sent.isEmpty { to.binding.pull() }
      to.binding.held()
      return sent.map(\.id)
    }
  }
}

@MainActor @Test(arguments: [false, true])
func aCardWrittenLastInALaneStaysLastOnBothDevicesThoughTheOneAboveItWasNeverStoredWhereItIsDrawn(second: Bool) {
  let both = Loose(), d = second ? both.y : both.x
  d.make(card("n", 24, 216, ""))
  d.type("last")
  both.sync()
  d.end()
  let sent = both.sync()
  for e in [both.x, both.y] { #expect(e.orders == ["bcn", "bcn"]) }
  #expect(sent == ["c"], "the place left behind, and nothing back from the other device")
  // nor does a rest, or another edit, write any more
  for e in [both.x, both.y] { e.binding.flush() }
  #expect(both.sync() == [])
  d.begin("n")
  d.end()
  #expect(both.sync() == [], "opened, nothing typed")
}

@MainActor @Test func aNewCardClosedWithNothingTypedWritesNoPlaceOfTheCardsAroundItThoughAPlaceInItsLaneWasNeverStored() {
  let both = Loose()
  both.x.make(card("n", 24, 216, ""))
  both.x.binding.flush()
  both.x.open = nil
  both.x.model.cancel()
  both.x.binding.flush()
  #expect(both.sync() == ["n"], "the card made and taken back alone")
}

@MainActor @Test(arguments: [("z", [624, 696]), ("y", [624, 960])])
func aLongTextPutAtAStrokeIntoACardAtAFullLanesEndIsInTheLaneOnBothDevicesAndUndoneInOneStep(id: String, want: [Int]) {
  let d = Shared([card("a", 24, 72, "x" + String(repeating: "\n", count: 20)), card("y", 24, 624, "x"), card("z", 24, 696, "x")])
  func expect(_ ys: [Int], _ h: Double, _ what: Comment) {
    #expect(d.shown() == ["a 24 72", "y 24 \(ys[0])", "z 24 \(ys[1])"], what)
    #expect([d.model.board.lanes[0].h, d.store.board(d.id).lanes[0].h] == [h, h], what)
  }
  d.model.perform("Edit Card") {
    $0.setText(id, "x" + String(repeating: "\n", count: 11))
    d.binding.restack?(&$0)
  }
  expect(want, 1032, "pasted")
  d.model.undoManager.undo()
  expect([624, 696], 720, "undone")
  d.model.undoManager.redo()
  expect(want, 1032, "redone")
  d.theirs(card("a", 24, 72, "x" + String(repeating: "\n", count: 24)))
  #expect(d.shown() == ["a 24 72", "y 24 \(want[0] + 96)", "z 24 \(want[1] + 96)"], "the card above grown there")
  #expect(d.model.board.lanes[0].h == 1128)
}

@MainActor @Test(arguments: [false, true], [false, true])
func aCardMadeBelowOneAnotherWasWritingClosesUpOnceTheirsIsDroppedAndStaysOnceItIsFinishedButNotWhileTypedInto(finished: Bool, typing: Bool) {
  let (store, id, model, binding) = opened(board([], [lane("l", 0, 0, 288, 720)]))
  let theirs = card("t", 24, 72)
  var writing = true
  binding.restack = { [unowned model] in $0.gravity(h48, beside: model.beside) }
  binding.shown = { [unowned model] in
    var b = model.board
    if writing && b.card("t") == nil { b.cards.append(theirs) }
    return b
  }
  model.beside = Beside(binding.shown(), over: model.board, heightOf: h48)
  model.begin()
  var mine = ""
  model.update { [unowned model] in mine = $0.placeCard(x: 120, y: 300, heightOf: h48, beside: model.beside) }
  var y: Double { model.board.card(mine)!.y }
  if !typing { model.end("New Card") }
  binding.flush()
  binding.held()
  #expect(y == 144)
  if finished {
    store.merge([Incoming(id: "t", version: 9, record: Records.card(theirs, board: id, order: "z"))])
    binding.pull()
  }
  writing = false
  binding.held()
  if typing {
    #expect(y == 144, "while typed into")
    model.end("New Card")
  }
  #expect(y == (finished ? 144 : 72))
  #expect(model.beside.board.cards.isEmpty)
  var other = store.board(id)
  other.gravity(h48)
  #expect(other.card(mine)!.y == y, "as the other device stacks it")
}

/// What a person goes on with in the event that ends an edit.
private enum Next: CaseIterable { case press, drag, edit, lane, recolour }

@MainActor @Test(arguments: Next.allCases, [false, true])
private func whatWasTypedLastIsWrittenAsTheNextGestureBeginsAndKeptWhateverItEndsWith(next: Next, closed: Bool) {
  let e = Editing(board([card("a", 24, 72, "x"), card("b", 24, 144, "b"), card("n", 24, 216, "n")], [lane("l", 0, 0, 288), lane("m", 480, 0, 288)]))
  let canvas = CanvasCore(model: e.model)
  canvas.heightOf = h48
  e.type("x mine")
  e.binding.flush()
  e.type("x mine, all")
  e.open = nil
  e.model.end("Edit Card")
  if next == .recolour { e.model.perform("Colour") { $0.setColor(["a"], 4) } }
  switch next {
  case .edit:
    e.open = "b"
    e.model.begin()
  case .lane: canvas.press(at: Point(x: 600, y: 12))
  default: canvas.press(at: Point(x: 40, y: 160))
  }
  if next == .drag { canvas.dragged(to: Point(x: 40, y: 400)) }
  #expect(e.model.inGesture)
  // as the app saves when it closes or the Mac sleeps
  if closed { e.binding.flush() }
  #expect(e.store.board(e.id).card("a")?.text == "x mine, all")
  if closed { return }
  e.store.merge([Incoming(id: "n", version: 2, record: .marker("card"))])
  e.binding.pull()
  e.open = nil
  if next == .edit { e.model.end("Edit Card") } else { canvas.release() }
  e.binding.flush()
  for b in [e.model.board, e.store.board(e.id)] {
    #expect(b.card("a")?.text == "x mine, all")
    #expect(b.card("a")?.color == (next == .recolour ? 4 : 1))
    #expect(b.card("n") == nil)
  }
}

@MainActor @Test func aCardBeingTypedInStaysWhereItIsInItsLaneThroughAMergeAndOnlyItIsWrittenAsOnesOwn() {
  let d = Shared([card("a", 24, 72, "x"), card("b", 24, 144, "x")])
  d.binding.editing = { "a" }
  d.model.begin()
  d.model.update { $0.setText("a", "xy") }
  settle(d.store)
  var theirs = card("b", 24, 144, "x")
  theirs.color = 3
  d.theirs(theirs)
  settle(d.store)
  #expect(d.model.board.card("a")!.y == 72 && d.model.board.card("b")!.y == 144)
  d.model.end("Edit Card")
  d.binding.flush()
  #expect(d.store.pending.isEmpty)
  #expect(d.shown() == ["a 24 72", "b 24 144"])
}

@MainActor @Test func aCardOpenButNotTypedInHasNothingToWriteThoughTheCardsBelowHaveMoved() {
  let d = Shared([card("a", 24, 72, "x"), card("b", 24, 144, "x")])
  d.binding.editing = { "a" }
  d.model.begin()
  d.model.update { put(&$0, "b", 24, 168) }
  #expect(!d.binding.flush())
  d.model.update { $0.setText("a", "xy") }
  #expect(d.binding.flush())
}

@MainActor @Test func typingTakenBackAfterAnotherDevicesChangeMergedIsTakenBackForThemToo() {
  let d = Shared([card("a", 24, 72, "x"), card("b", 24, 144, "x")])
  d.binding.editing = { "a" }
  d.model.begin()
  d.model.update { $0.setText("a", "xy") }
  var theirs = card("b", 24, 144, "x")
  theirs.color = 3
  d.theirs(theirs)
  d.model.update { $0.setText("a", "x") }
  d.binding.flush()
  #expect(d.store.board(d.id).card("a")!.text == "x")
}
