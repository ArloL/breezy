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

  init(_ contents: Board = board([card("a", 0, 0, "x")]), edit: String = "a") {
    (store, id, model, binding) = opened(contents)
    open = edit
    binding.editing = { [unowned self] in open }
    binding.blocked = { [unowned self] b in
      open = nil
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
  let expected = (deleted ? [] : ["a x theirs| 0 0"]) + (typed ? ["copy x mine| 24 24"] : [])
  #expect(e.open == nil)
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
  let expected = ["a x| 0 0"] + (typed.isEmpty ? [] : ["copy x mine| 24 24"])
  #expect(e.open == nil)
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
  binding.blocked = { model.cancel(to: $0) }
  binding.flush()
  settle(store, version: 2)
  model.update { $0.setText("n", "n, typed on") }
  binding.taken = { ["n"] }
  binding.held()
  binding.flush()
  for b in [store.board(id), model.board] { #expect(shown(b, "n") == ["copy n, typed on| 24 24", "n n| 0 0"]) }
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
  for b in [e.store.board(e.id), e.model.board] { #expect(shown(b) == ["a x theirs| 0 0", "copy x mine|mine 24 24"]) }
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
  #expect(shown(e.store.board(e.id)) == ["a x mi| 0 0", "copy x mine| 24 24"])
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
