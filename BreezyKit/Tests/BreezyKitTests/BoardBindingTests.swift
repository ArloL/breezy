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

@MainActor @Test(arguments: [true, false]) func typingOnInACardWhoseTextAnotherDeviceChangedMeanwhileKeepsBothTexts(typedAway: Bool) {
  // row F4, as web/test/binding.test.ts has it
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  model.begin()
  if typedAway { model.update { $0.setText("a", "x mine") } }
  binding.flush()
  store.merge([Incoming(id: "a", version: 2, record: Records.card(card("a", 0, 0, "x theirs"), board: id, order: store.orders(of: id)["a"] ?? "m"))])
  binding.pull()
  model.update { $0.setText("a", "x mine, typed on") }
  model.end("Edit Card")
  binding.flush()
  let texts = store.board(id).cards.map(\.text)
  #expect(texts.contains("x mine, typed on"))
  #expect(texts.contains("x theirs"), "\(texts)")
}

@MainActor @Test(arguments: [true, false]) func typingOnInACardAnotherDeviceDeletedMeanwhileKeepsTheTypedText(typedAway: Bool) {
  // row F4, as web/test/binding.test.ts has it
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  model.begin()
  if typedAway { model.update { $0.setText("a", "x mine") } }
  binding.flush()
  store.merge([Incoming(id: "a", version: 2, record: .marker("card"))])
  binding.pull()
  model.update { $0.setText("a", "x mine, typed on") }
  model.end("Edit Card")
  binding.flush()
  let texts = store.board(id).cards.map(\.text)
  #expect(texts.contains("x mine, typed on"), "\(texts)")
}

@MainActor @Test func typingOnInACardChangedElsewhereGoesOnInTheMergesCopyShownBesideItOnceTheEditEnds() async throws {
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x"), card("b", 0, 400, "other")]))
  model.begin()
  model.update { $0.setText("a", "x mine") }
  binding.flush()
  store.merge([Incoming(id: "a", version: 2, record: Records.card(card("a", 0, 0, "x theirs"), board: id, order: store.orders(of: id)["a"] ?? "m"))])
  binding.pull()
  model.update { $0.setText("a", "x mine, typed on") }
  binding.flush()
  model.update { $0.setText("a", "x mine, typed on and on") }
  model.end("Edit Card")
  let shown = { (b: Board) in b.cards.map { "\($0.text) \(Int($0.x)) \(Int($0.y))" }.sorted() }
  let expected = ["other 0 400", "x mine, typed on and on 24 24", "x theirs 0 0"]
  try await eventually { shown(model.board) == expected }
  #expect(shown(store.board(id)) == expected)
  model.begin()
  model.update { $0.setText("a", "x theirs, mine too") }
  model.end("Edit Card")
  binding.flush()
  #expect(store.board(id).card("a")?.text == "x theirs, mine too", "diverted no longer")
}

@MainActor @Test(arguments: [false, true]) func typingOnInACopyAnotherDeviceChangedOrDeletedMeanwhileKeepsEveryText(deleted: Bool) throws {
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  model.begin()
  model.update { $0.setText("a", "x mine") }
  binding.flush()
  store.merge([Incoming(id: "a", version: 2, record: Records.card(card("a", 0, 0, "x theirs"), board: id, order: store.orders(of: id)["a"] ?? "m"))])
  binding.pull()
  model.update { $0.setText("a", "x mine, typed on") }
  binding.flush()
  settle(store, version: 3)
  let copy = try #require(binding.diverted["a"])
  let stored = try #require(store.board(id).card(copy))
  var edited = stored
  edited.text = "x mine, theirs"
  let theirs = deleted ? Record.marker("card") : Records.card(edited, board: id, order: store.orders(of: id)[copy] ?? "m")
  store.merge([Incoming(id: copy, version: 4, record: theirs)])
  binding.pull()
  model.update { $0.setText("a", "x mine, typed on and on") }
  model.end("Edit Card")
  binding.flush()
  let texts = store.board(id).cards.map(\.text).sorted()
  #expect(texts == (deleted ? ["x mine, typed on and on", "x theirs"] : ["x mine, theirs", "x mine, typed on and on", "x theirs"]))
}

@MainActor @Test(arguments: [false, true], [false, true])
func keysTypedIntoACardAnotherDeviceTookMeanwhileGoToACopyWhetherTheEditEndsOrIsCancelled(typedOn: Bool, cancelled: Bool) async throws {
  // as web/test/binding.test.ts has it
  let (store, id, model, binding) = opened(board([card("a", 0, 0, "x")]))
  binding.taken = { ["a"] }
  model.begin()
  model.update { $0.setText("a", "x mine") }
  binding.flush()
  let typed = typedOn ? "x mine, typed on" : "x mine"
  if typedOn { model.update { $0.setText("a", typed) } }
  if cancelled { model.cancel() } else { model.end("Edit Card") }
  binding.flush()
  let shown = { (b: Board) in b.cards.map { "\($0.id == "a" ? "a" : "copy") \($0.text) \(Int($0.x)) \(Int($0.y))" }.sorted() }
  let expected = ["a x 0 0", "copy \(typed) 24 24"]
  #expect(shown(store.board(id)) == expected)
  try await eventually { shown(model.board) == expected }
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
