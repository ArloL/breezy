import Foundation
import Testing
@testable import BreezyKit

/// A board in a store, opened as the Mac opens it: stacked, by a model and a binding made anew each time.
@MainActor private final class Shown {
  let store = Store(), id: String, history = BoardHistory()
  private(set) var model: BoardModel!
  private var binding: BoardBinding!
  private var version = 1

  init(_ b: Board) {
    id = store.createBoard(title: "B", contents: b)
    settle(store)
    open()
  }

  private static func restack(_ b: inout Board) {
    let heights = Dictionary(uniqueKeysWithValues: b.cards.map { ($0.id, Double(24 * (1 + $0.text.components(separatedBy: "\n").count))) })
    b.gravity { heights[$0]! }
  }

  func open() {
    var b = store.board(id)
    Self.restack(&b)
    model = BoardModel(board: b, history: history)
    binding = BoardBinding(id: id, model: model, store: store) { _, _ in }
    binding.restack = Self.restack
  }

  /// Another board is shown in the window for a while.
  func leave() {
    binding.flush()
    (model, binding) = (nil, nil)
  }

  func theirs(_ change: (inout Board) -> Void) {
    binding?.flush()
    settle(store, version: version)
    var b = store.board(id)
    let was = b
    change(&b)
    version += 1
    store.merge(Records.changes(from: was, to: b, board: id, orders: store.orders(of: id)).map { rid, c in
      var r = store.state.records[rid]?.current ?? Record([:])
      switch c {
      case .deleted(let kind): r = .marker(kind)
      case .fields(let f): r.fields.merge(f) { _, new in new }
      }
      return Incoming(id: rid, version: version, record: r)
    })
    binding?.pull()
  }

  /// The board as shown and as stored, the lanes by id, as the store has them, and the names of the next undo and redo.
  func all() -> [String] {
    binding.flush()
    let u = model.undoManager, stored = store.board(id)
    return model.board.cards.map { "\($0)" } + model.board.lanes.sorted { $0.id < $1.id }.map { "\($0)" }
      + stored.cards.map { "stored \($0)" } + stored.lanes.map { "stored \($0)" }
      + ["undo \(u.canUndo) \(u.undoActionName)", "redo \(u.canRedo) \(u.redoActionName)"]
  }
}

private let lanes = board(
  [card("a", 24, 72), card("b", 24, 144), card("c", 24, 216), card("d", 384, 72), card("loose", 960, 0)], [lane("l", 0, 0, 288), lane("m", 360, 0, 288)])

/// One of each kind of step, ids given so that two boards get the same.
@MainActor private func steps(_ m: BoardModel) {
  m.perform("New Card") { $0.cards.append(card("new", 24, 288, "")) }
  m.perform("Move") { $0.cards[$0.cardIndex("a")!].y = 150 }
  m.perform("Move") { ($0.cards[$0.cardIndex("b")!].x, $0.cards[$0.cardIndex("b")!].y) = (384, 80) }
  m.perform("Colour") { $0.setColor(["c", "loose"], 4) }
  m.begin()
  m.update { $0.setText("c", "1\n2\n3") }
  m.update { $0.setNotes("c", "back") }
  m.update { $0.finishEdit("c") }
  m.end("Edit Card")
  m.perform("Move") { $0.cards.append($0.cards.remove(at: $0.cardIndex("loose")!)) }
  m.perform("New Lane") { $0.lanes.insert(lane("k", 1200, 0, 288), at: 0) }
  m.perform("Rename Lane") { $0.setLaneTitle("l", "Doing") }
  m.perform("Delete") { $0.remove(["c", "m", "d"]) }
}

@MainActor @Test(arguments: ["alone", "changed by another meanwhile"])
func backOnABoardUndoAndRedoGoAsIfOneHadNeverLeft(_ how: String) {
  let stays = Shown(lanes), leaves = Shown(lanes)
  func both(_ what: String, _ act: (Shown) -> Void) {
    act(stays)
    leaves.leave()
    leaves.open()
    act(leaves)
    #expect(leaves.all() == stays.all(), "\(what)")
  }
  steps(stays.model)
  steps(leaves.model)
  #expect(leaves.all() == stays.all())
  if how != "alone" {
    leaves.leave()
    for s in [stays, leaves] {
      s.theirs { b in
        b.setText("a", "theirs")
        b.remove(["new"])
        b.setColor(["loose"], 2)
        b.cards.append(card("n", 24, 400, "new of theirs"))
      }
    }
    leaves.open()
    #expect(leaves.all() == stays.all())
  }
  for i in 1...9 { both("undo \(i)") { $0.model.undoManager.undo() } }
  #expect(!leaves.model.undoManager.canUndo && leaves.model.undoManager.canRedo)
  if how == "alone" { #expect(leaves.model.board == lanes) }
  for i in 1...9 { both("redo \(i)") { $0.model.undoManager.redo() } }
  #expect(!leaves.model.undoManager.canRedo && leaves.model.undoManager.canUndo)
}

@MainActor @Test func theStepsKeepNoModelLeft() {
  let s = Shown(lanes)
  steps(s.model)
  weak var left: BoardModel?
  left = s.model
  s.leave()
  #expect(left == nil && s.history.undoManager.canUndo)
}

@MainActor @Test func aBoardsStepsLastUntilItIsDeletedMovedOrGoneWithItsSpace() throws {
  let spaces = try Spaces(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
  let space = spaces.newSpace(server: testServer, name: "Work"), local = spaces.local!
  /// A board of `g` with a step taken on it.
  func made(_ g: Spaces.Group) -> String {
    let id = g.store.createBoard(title: "B", contents: lanes)
    BoardModel(board: g.store.board(id), history: spaces.history(of: id)).perform("Colour") { $0.setColor(["a"], 3) }
    return id
  }
  func kept(_ id: String) -> Bool { spaces.history(of: id).undoManager.canUndo }
  let stays = made(local), deleted = made(local), moved = made(local), theirs = made(space), left = made(space)
  local.store.renameBoard(stays, "Renamed")
  local.store.apply([deleted: .fields(["title": .string("C")])])
  #expect([stays, deleted, moved, theirs, left].allSatisfy(kept))
  local.store.deleteBoard(deleted)
  let new = try #require(spaces.move(moved, to: space))
  settle(space.store)
  space.store.merge([Incoming(id: theirs, version: 2, record: .marker("board"))])
  #expect(kept(stays) && kept(left) && ![deleted, moved, new, theirs].contains(where: kept))
  spaces.leave(space)
  #expect(kept(stays) && !kept(left))
}

/// A board with a step taken on it, another beside it, and a space, their names given from the first's list.
@MainActor private final class Named {
  let spaces: Spaces, space: Spaces.Group, shown: String, other: String, model: BoardModel
  var lost = 0

  init() throws {
    spaces = try Spaces(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
    space = spaces.newSpace(server: testServer, name: "Work")
    shown = space.store.createBoard(title: "Shown", contents: lanes)
    other = spaces.local.store.createBoard(title: "Other")
    model = BoardModel(board: space.store.board(shown), history: spaces.history(of: shown))
    model.perform("Colour") { $0.setColor(["a"], 3) }
    spaces.onStepLost = { [unowned self] in lost += 1 }
  }

  var undo: UndoManager { model.undoManager }
  /// The names, the card's colour, and what Undo and Redo would do.
  var all: [String] {
    [space.store.title(of: shown), spaces.group(of: other)?.store.title(of: other), space.store.name].map { $0 ?? "none" }
      + ["\(model.board.card("a")!.color)", undo.undoActionName, undo.redoActionName]
  }
  func name(_ id: String, _ title: String) { spaces.renameBoard(id, title, in: model.history) }
}

@MainActor @Test func aNameGivenInTheListIsTheLastStep() throws {
  let n = try Named()
  n.name(n.shown, "Plans")
  n.name(n.other, "Away")
  n.spaces.rename(n.space, "Home", in: n.model.history)
  n.name(n.other, "Away")
  #expect(n.all == ["Plans", "Away", "Home", "3", "Rename Space", ""])
  n.undo.undo()
  #expect(n.all == ["Plans", "Away", "Work", "3", "Rename Board", "Rename Space"])
  n.undo.undo()
  #expect(n.all == ["Plans", "Other", "Work", "3", "Rename Board", "Rename Board"])
  n.undo.undo()
  #expect(n.all == ["Shown", "Other", "Work", "3", "Colour", "Rename Board"])
  n.undo.undo()
  #expect(n.all[3] == "1")
  for _ in 1...4 { n.undo.redo() }
  #expect(n.all == ["Plans", "Away", "Home", "3", "Rename Space", ""] && n.lost == 0)
}

@MainActor @Test func aNameSomeoneElseChangedSinceStaysAndNothingElseIsTakenBack() throws {
  let n = try Named()
  n.name(n.shown, "Plans")
  settle(n.space.store)
  n.space.store.merge([Incoming(id: n.shown, version: 9, record: Record(["kind": .string("board"), "title": .string("Theirs")]))])
  n.undo.undo()
  #expect(n.all == ["Theirs", "Other", "Work", "3", "Colour", ""] && n.lost == 1)
  // once undone, their name stays before a redo too
  n.name(n.other, "Away")
  n.undo.undo()
  n.spaces.local.store.renameBoard(n.other, "Else")
  n.undo.redo()
  #expect(n.all.prefix(4) == ["Theirs", "Else", "Work", "3"] && n.lost == 2)
  // a board gone has no name to give back
  n.name(n.other, "Gone")
  n.spaces.local.store.deleteBoard(n.other)
  n.undo.undo()
  #expect(n.all.prefix(4) == ["Theirs", "none", "Work", "3"] && n.lost == 3)
}
