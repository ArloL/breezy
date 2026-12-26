import Foundation
import Testing
@testable import BreezyKit

/// As if every pending record had been pushed and taken at `version`.
func settle(_ s: Store, version: Int = 1) {
  for p in s.pending { s.accepted(p.id, version: version, record: p.record) }
}

@Test func aNewBoardWaitsToBePushed() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0)]))
  #expect(s.boards.map(\.title) == ["Plans"])
  #expect(s.title(of: id) == "Plans")
  #expect(s.board(id) == board([card("c", 0, 0)]))
  #expect(Set(s.pending.map(\.id)) == [id, "c"])
}

@Test func acceptedRecordsStopWaitingUnlessChangedSince() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0)]))
  let sent = s.pending
  s.apply(["c": .fields(["color": .number(2)])])
  for p in sent { s.accepted(p.id, version: 1, record: p.record) }
  #expect(s.pending.map(\.id) == ["c"])
  #expect(s.state.records[id]!.version == 1)
}

@Test func aMergeComesInWhereNothingWaits() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0)]))
  settle(s)
  var r = s.state.records["c"]!.current
  r["text"] = .string("theirs")
  var heard: [(Set<String>, Bool)] = []
  s.onChange = { heard.append(($0, $1)) }
  s.merge([Incoming(id: "c", version: 2, record: r)])
  #expect(s.board(id).card("c")!.text == "theirs")
  #expect(s.pending.isEmpty)
  #expect(heard.count == 1 && heard[0].0 == [id] && heard[0].1)
}

@Test func anOlderVersionIsIgnored() {
  let s = Store()
  _ = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "now")]))
  settle(s, version: 5)
  var r = s.state.records["c"]!.current
  r["text"] = .string("old")
  s.merge([Incoming(id: "c", version: 4, record: r)])
  #expect(s.state.records["c"]!.current["text"] == .string("now"))
}

@Test func editsAndMergesCombineFieldByField() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "x")]))
  settle(s)
  s.apply(["c": .fields(["color": .number(3)])])
  var r = s.state.records["c"]!.base!
  r["text"] = .string("theirs")
  s.merge([Incoming(id: "c", version: 2, record: r)])
  let c = s.board(id).card("c")!
  #expect(c.color == 3 && c.text == "theirs")
  #expect(s.pending.map(\.id) == ["c"])
}

@Test func aTextConflictAddsACopyCard() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "x")]))
  settle(s)
  s.apply(["c": .fields(["text": .string("mine")])])
  var r = s.state.records["c"]!.base!
  r["text"] = .string("theirs")
  s.merge([Incoming(id: "c", version: 2, record: r)])
  #expect(s.board(id).cards.map(\.text).sorted() == ["mine", "theirs"])
}

@Test func editsToADeletedRecordAreDropped() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0)]))
  settle(s)
  s.merge([Incoming(id: "c", version: 2, record: .marker("card"))])
  s.apply(["c": .fields(["color": .number(3)])])
  #expect(s.board(id).cards.isEmpty)
  #expect(s.state.records["c"]!.current.deleted)
}

@Test func aNewRecordOnADeletedBoardIsDropped() {
  let s = Store()
  let id = s.createBoard(title: "Plans")
  s.deleteBoard(id)
  var heard = 0
  s.onChange = { _, _ in heard += 1 }
  s.apply(Records.changes(from: Board(), to: board([card("c", 0, 0)]), board: id, orders: [:]))
  #expect(s.state.records["c"] == nil)
  #expect(heard == 0)
}

@Test func deletingABoardDeletesWhatIsOnIt() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0)], [lane("l", 0, 0)]))
  s.deleteBoard(id)
  #expect(s.boards.isEmpty)
  #expect(s.title(of: id) == nil)
  #expect(["c", "l", id].allSatisfy { s.state.records[$0]!.current.deleted })
}

@Test func renamingABoardChangesOnlyItsTitle() {
  let s = Store()
  let id = s.createBoard(title: "Plans")
  s.renameBoard(id, "Ideas")
  #expect(s.boards.map(\.title) == ["Ideas"])
}

@Test func joiningReplacesTheBoardsHere() {
  let s = Store()
  _ = s.createBoard(title: "Mine")
  let invite = Invite(server: "https://example.com/sync.php", space: Base64URL.encode(randomBytes(16)), secret: Base64URL.encode(randomBytes(32)))
  s.join(invite)
  #expect(s.boards.isEmpty)
  #expect(s.state.invite == invite)
  #expect(s.state.cursor == 0)
}

@Test func startingToSyncPushesEverything() throws {
  let s = Store()
  _ = s.createBoard(title: "Plans", contents: board([card("c", 0, 0)]))
  settle(s)
  let invite = s.startSyncing(server: "https://example.com/sync.php")
  #expect(s.state.invite == invite)
  #expect(s.pending.count == 2 && s.pending.allSatisfy { $0.base == 0 })
  #expect(try SpaceKeys(state: s.state).space.count == 16)
}

@Test func theStateSurvivesItsFile() throws {
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let file = StoreFile(url: dir.appendingPathComponent("space.json"))
  #expect(try file.load() == nil)
  let s = Store()
  _ = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "Kept")]))
  file.save(s.state, wait: true)
  #expect(try file.load() == s.state)
  let mode = try FileManager.default.attributesOfItem(atPath: file.url.path)[.posixPermissions] as? Int
  #expect(mode == 0o600)
}

@Test func saveCanWaitForTheWrite() throws {
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let file = StoreFile(url: dir.appendingPathComponent("space.json"))
  let s = Store()
  _ = s.createBoard(title: "First")
  file.save(s.state)
  _ = s.createBoard(title: "Second")
  file.save(s.state, wait: true)
  #expect(try file.load()?.records.count == 2)
}

@Test func aFileFromBeforeEpochsStillLoads() throws {
  let json = #"{"cursor":3,"records":{},"held":{},"unreadable":0,"server":"https://example.com/sync.php"}"#
  let state = try JSONDecoder().decode(SpaceState.self, from: Data(json.utf8))
  #expect(state.cursor == 3 && state.epoch == nil && !state.resync)
}

@Test func aNewEpochIsTakenAndAChangedOneResyncs() {
  let s = Store()
  _ = s.createBoard(title: "Plans")
  settle(s, version: 4)
  s.advance(to: 4)
  #expect(!s.note(epoch: "e1"))
  #expect(s.state.epoch == "e1" && s.state.cursor == 4)
  #expect(!s.note(epoch: "e1"))
  s.noteUnreadable()
  #expect(s.note(epoch: nil))
  #expect(s.state.unreadable == 0)
  #expect(s.state.resync && s.state.cursor == 0 && s.state.epoch == nil)
  #expect(s.state.records.values.allSatisfy { $0.version == 0 })
  s.resynced()
  #expect(!s.state.resync && s.pending.count == 1 && s.pending[0].base == 0)
  #expect(!s.note(epoch: "e2"))
  s.startSyncing(server: "https://example.com/sync.php")
  #expect(s.state.epoch == nil)
}

@Test func aResyncTakesAStaleRecordAsBaseAndMergesAFreshOne() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "mine")]))
  settle(s, version: 4)
  _ = s.note(epoch: "e1")
  _ = s.note(epoch: "e2")
  var backup = s.state.records["c"]!.current
  backup["text"] = .string("backup")
  s.merge([Incoming(id: "c", version: 2, record: backup, stale: true)])
  #expect(s.state.records["c"]!.base == backup)
  #expect(s.pending.map(\.id) == ["c"] && s.pending[0].base == 2 && s.pending[0].record["text"] == .string("mine"))
  var fresh = s.state.records[id]!.current
  fresh["title"] = .string("Ideas")
  s.merge([Incoming(id: id, version: 7, record: fresh)])
  #expect(s.title(of: id) == "Ideas")
  #expect(s.state.records[id]!.base == fresh && s.state.records[id]!.version == 7)
}

@Test func aResyncTakesAStaleRecordOfTheVersionThisDeviceHadAsBase() {
  let s = Store()
  _ = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "mine")]))
  settle(s, version: 4)
  _ = s.note(epoch: "e1")
  _ = s.note(epoch: "e2")
  var backup = s.state.records["c"]!.current
  backup["text"] = .string("backup")
  s.merge([Incoming(id: "c", version: 4, record: backup, stale: true)])
  #expect(s.state.records["c"]!.base == backup)
  #expect(s.state.records["c"]!.current["text"] == .string("mine"))
}

@Test func aResyncMergesARecordNotStaleOfAVersionThisDeviceHad() {
  let s = Store()
  _ = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "mine")]))
  settle(s, version: 4)
  _ = s.note(epoch: "e1")
  _ = s.note(epoch: "e2")
  var other = s.state.records["c"]!.current
  other["text"] = .string("other")
  s.merge([Incoming(id: "c", version: 4, record: other)])
  #expect(s.state.records["c"]!.current["text"] == .string("other"))
}

@Test func aRecordOfTheVersionThisDeviceHasIsLeftAlone() {
  let s = Store()
  _ = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "mine")]))
  settle(s, version: 4)
  var other = s.state.records["c"]!.current
  other["text"] = .string("other")
  s.merge([Incoming(id: "c", version: 4, record: other)])
  #expect(s.state.records["c"]!.current["text"] == .string("mine"))
}

@Test func aResyncMergesABackupNewerThanThisDevice() {
  let s = Store()
  _ = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "old")]))
  settle(s, version: 2)
  _ = s.note(epoch: "e1")
  _ = s.note(epoch: "e2")
  var backup = s.state.records["c"]!.current
  backup["text"] = .string("newer")
  s.merge([Incoming(id: "c", version: 5, record: backup, stale: true)])
  #expect(s.state.records["c"]!.current == backup && s.state.records["c"]!.base == backup)
  s.resynced()
  #expect(s.state.records.values.allSatisfy { $0.prior == nil })
  #expect(!s.pending.contains { $0.id == "c" })
}

@Test func aSpaceIsNamedByItsRecordElseItsInvite() {
  let s = Store()
  #expect(s.name == nil)
  let invite = Invite(server: "https://example.com/sync.php", space: newID(), secret: Base64URL.encode(randomBytes(32)), name: "Ours")
  s.join(invite)
  #expect(s.name == "Ours")
  #expect(s.pending.isEmpty)
  s.rename("Home")
  #expect(s.name == "Home")
  #expect(s.invite?.name == "Home")
  #expect(s.boards.isEmpty)
  #expect(s.pending.map(\.id) == [invite.space])
  #expect(s.pending[0].record == Records.space(name: "Home"))
}

@Test func aMergedNameIsReported() {
  let s = Store()
  s.startSyncing(server: "https://example.com/sync.php")
  let space = s.state.space!
  var heard: Set<String> = []
  s.onChange = { boards, _ in heard = boards }
  s.merge([Incoming(id: space, version: 1, record: Records.space(name: "Work"))])
  #expect(s.name == "Work")
  #expect(heard == [space])
}

@Test func aStoreNotSyncingHasNoNameToChange() {
  let s = Store()
  s.rename("Home")
  #expect(s.name == nil)
  #expect(s.state.records.isEmpty)
}

@Test func boardsGoByTitleAndThoseTitledAlikeByID() {
  let s = Store()
  let board = { (title: String) in Change.fields(["kind": .string("board"), "title": .string(title)]) }
  s.apply(["a": board("Beta"), "z": board("Alpha"), "m": board("Alpha")])
  #expect(s.boards.map(\.id) == ["m", "z", "a"])
}

@Test func ordersAreOfTheBoardsCardsStillThere() {
  let s = Store()
  let on = { (kind: String, board: String, order: String) in
    Change.fields(["kind": .string(kind), "board": .string(board), "order": .string(order)])
  }
  s.apply(["B": .fields(["kind": .string("board")]), "C": .fields(["kind": .string("board")])])
  s.apply(["c1": on("card", "B", "a"), "c2": on("card", "B", "b"), "c3": on("card", "C", "c"), "l": on("lane", "B", "d")])
  s.apply(["c2": .deleted("card")])
  #expect(s.orders(of: "B") == ["c1": "a"])
}

@Test func localEditsAreReportedAsLocalAndJoiningAsRemote() {
  let s = Store()
  var remote: [Bool] = []
  s.onChange = { remote.append($1) }
  _ = s.createBoard(title: "Mine")
  s.join(Invite(server: "https://example.com/sync.php", space: Base64URL.encode(randomBytes(16)), secret: Base64URL.encode(randomBytes(32))))
  #expect(remote == [false, true])
}

@Test func startingToSyncEndsAResync() {
  var resyncing = SpaceState()
  resyncing.resync = true
  let s = Store(state: resyncing)
  s.startSyncing(server: "https://example.com/sync.php")
  #expect(!s.state.resync)
}

// the wait is the caller's clock, handed in: a test that slept 100 ms and expected no save yet lost that race on a
// loaded runner
@MainActor @Test func scheduledSavesComeOnceHoweverOftenAskedAndAgainAfter() {
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  var waiting: [() -> Void] = []
  let file = StoreFile(url: dir.appendingPathComponent("space.json"), later: { waiting.append($0) })
  var saves = 0
  let state = { saves += 1; return SpaceState() }
  for _ in 0..<3 { file.scheduleSave(state) }
  #expect(waiting.count == 1)
  #expect(saves == 0)
  waiting.removeFirst()()
  #expect(saves == 1)
  file.scheduleSave(state)
  #expect(waiting.count == 1)
  waiting.removeFirst()()
  #expect(saves == 2)
}

/// Every text a store shows, on any of its boards.
private func texts(_ s: Store) -> [String] { s.boards.flatMap { s.board($0.id).cards.map(\.text) }.sorted() }
/// Another device deleted board `id` with its cards, as the server tells it.
private func deleteElsewhere(_ s: Store, _ id: String, _ cards: [String]) {
  s.merge([Incoming(id: id, version: 2, record: .marker("board"))] + cards.map { Incoming(id: $0, version: 2, record: .marker("card")) })
}

@Test(arguments: [true, false])
func whatWasTypedIntoACardShowsOnABoardOfItsOwnOnceAnotherDeviceDeletedItsBoard(held: Bool) {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "x"), card("d", 240, 0, "other")]))
  settle(s)
  s.keeps = { held && $0 == "c" }
  s.apply(["c": .fields(["text": .string("x mine")])])
  var heard: [Set<String>] = []
  s.onChange = { boards, _ in heard.append(boards) }
  deleteElsewhere(s, id, ["c", "d"])
  // what the editor had not written yet, as the open board closes
  if held { s.apply(["c": .fields(["text": .string("x mine on")])]) }
  let kept = s.rescue(id)
  #expect(texts(s) == [held ? "x mine on" : "x mine"])
  #expect(s.boards.map(\.id) == [kept].compactMap { $0 })
  #expect(s.boards.map(\.title) == ["Kept from a deleted board"])
  #expect(heard.last == kept.map { [$0] })
  #expect(s.rescue(id) == nil, "kept twice")
  #expect(texts(s) == [held ? "x mine on" : "x mine"])
}

@Test func aDeletedBoardWhoseCardsNobodyTypedIntoHereLeavesNoBoard() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "x"), card("d", 240, 0, "other")]))
  settle(s)
  s.apply(["d": .fields(["pos": .array([.number(48), .number(48)])])])
  s.merge([Incoming(id: id, version: 2, record: .marker("board"))])
  #expect(s.rescue(id) == nil)
  deleteElsewhere(s, id, ["c", "d"])
  #expect(s.rescue(id) == nil)
  #expect(s.boards.isEmpty)
  let mine = s.createBoard(title: "Mine", contents: board([card("e", 0, 0, "typed")]))
  #expect(s.rescue(mine) == nil, "a board that is there")
  s.deleteBoard(mine)
  #expect(s.rescue(mine) == nil, "a board deleted here")
}

@Test func aCardMadeAndFinishedWhileCutOffShowsOnABoardOfItsOwnThoughTheServerTookItFirst() {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "x")]))
  settle(s)
  s.apply(Records.changes(from: Board(), to: board([card("n", 240, 0, "new offline")]), board: id, orders: [:]))
  // one request: the push is taken, then the pull tells of the board
  settle(s, version: 3)
  deleteElsewhere(s, id, ["c"])
  let kept = s.rescue(id)
  #expect(texts(s) == ["new offline"])
  #expect(s.boards.map(\.id) == [kept].compactMap { $0 })
}

/// A card finished here before its board was deleted by a device that knew nothing of it shows on a board of its own
/// once a pull has reached the server's end, and none that was deleted with the board.
@Test(arguments: [false, true])
func aCardTheBoardsDeleterDidNotKnowShowsOnABoardOfItsOwnOnceAPullHasReachedTheEnd(known: Bool) {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "x")]))
  settle(s)
  s.apply(Records.changes(from: Board(), to: board([card("n", 240, 0, "new")]), board: id, orders: [:]))
  settle(s, version: 2)
  var heard: [Set<String>] = []
  s.onChange = { boards, _ in heard.append(boards) }
  // a full page ends on the board's marker: its cards' own may follow
  s.merge([Incoming(id: id, version: 3, record: .marker("board"))])
  s.advance(to: 3)
  #expect(s.rescue(id) == nil, "before the end")
  s.merge([Incoming(id: "c", version: 4, record: .marker("card"))] + (known ? [Incoming(id: "n", version: 5, record: .marker("card"))] : []))
  s.advance(to: 5)
  heard = []
  s.caughtUp()
  #expect(heard == (known ? [] : [[id]]))
  let kept = s.rescue(id)
  #expect((kept != nil) == !known)
  #expect(texts(s) == (known ? [] : ["new"]))
  s.caughtUp()
  #expect(heard.count == (known ? 0 : 2), "told once, and of the new board")
}

@Test(arguments: [false, true])
func aCardOnlyHeldOpenAsAnotherDeviceDeletedItsBoardMakesNoBoardUnlessTypedInto(typed: Bool) {
  let s = Store()
  let id = s.createBoard(title: "Plans", contents: board([card("c", 0, 0, "x")]))
  settle(s)
  s.keeps = { $0 == "c" }
  deleteElsewhere(s, id, ["c"])
  if typed { s.apply(["c": .fields(["text": .string("x mine")])]) }
  #expect((s.rescue(id) != nil) == typed)
  #expect(texts(s) == (typed ? ["x mine"] : []))
}

/// A device named `name`, in a space of its own or `invite`'s.
@MainActor private func named(_ name: String, _ server: FakeServer, _ invite: Invite? = nil) -> Device {
  let d = Device(server, joining: invite)
  d.store.maker = { name }
  if invite == nil { d.store.startSyncing(server: testServer) }
  return d
}

@MainActor private func sync(_ ds: Device...) async { for d in ds { await d.engine.sync() } }

@MainActor private func by(_ d: Device, _ ids: String...) -> [String?] { ids.map { d.store.state.records[$0]?.current["by"]?.string } }

@MainActor @Test func aCardOrBoardMadeInASpaceIsByThisDevicesNameALaneOrTheSpaceByNobodyNorAnythingOnItsOwnBoardsOrWithoutAName() {
  let a = named(" Ada ", FakeServer())
  let id = a.store.createBoard(title: "Plans", contents: board([card("c", 0, 0)], [lane("l", 0, 0)]))
  a.store.rename("Work")
  #expect(by(a, id, "c", "l", a.store.state.space!) == ["Ada", "Ada", nil, nil])
  let nameless = named("  ", FakeServer()).store, own = Store()
  own.maker = { "Ada" }
  for s in [nameless, own] {
    s.createBoard(title: "Plans", contents: board([card("c", 0, 0)]))
    #expect(s.pending.count == 2 && s.pending.allSatisfy { $0.record["by"] == nil })
  }
}

@MainActor @Test func aCardStaysByWhoMadeItThroughTheOthersEditsAMergeARenameAndTheUndoOfADelete() async {
  let server = FakeServer(), a = named("Ada", server), c = newID()
  let id = a.store.createBoard(title: "Plans", contents: board([card(c, 0, 0)]))
  await sync(a)
  let b = named("Ben", server, a.store.invite)
  await sync(b)
  a.edit(id) { $0.cards[0].color = 2 }
  b.edit(id) { $0.cards[0].text = "theirs" }
  b.store.renameBoard(id, "Plans 2")
  await sync(a, b, a)
  #expect(by(a, id, c) == ["Ada", "Ada"] && by(b, id, c) == ["Ada", "Ada"])
  #expect(a.store.board(id).cards[0].text == "theirs" && b.store.board(id).cards[0].color == 2)
  for pushed in [false, true] {
    let before = b.store.board(id)
    b.edit(id) { $0.cards = [] }
    if pushed { await sync(b, a) }
    b.edit(id) { $0 = before }
    if !pushed { #expect(b.store.pending.isEmpty, "a delete undone at once leaves nothing to push") }
    await sync(b, a)
    #expect(by(a, c) == ["Ada"] && by(b, c) == ["Ada"], "pushed: \(pushed)")
  }
}

@MainActor @Test func whatIsMadeBesideACardAsACopyAndTheBoardForWhatADeletedOneLeftAreByThisDevice() async throws {
  let server = FakeServer(), a = named("Ada", server), c = newID(), d = newID()
  let id = a.store.createBoard(title: "Plans", contents: board([card(c, 0, 0, "x"), card(d, 0, 96, "y")]))
  await sync(a)
  let b = named("Ben", server, a.store.invite)
  await sync(b)
  a.edit(id) { $0.cards[$0.cards.firstIndex { $0.id == c }!].text = "hers" }
  b.edit(id) { $0.cards[$0.cards.firstIndex { $0.id == c }!].text = "his" }
  await sync(a, b, a)
  let copy = try #require(b.store.board(id).cards.first { $0.text == "his" }).id
  #expect(by(b, c, copy) == ["Ada", "Ben"] && by(a, copy) == ["Ben"])
  b.edit(id) { $0.cards[$0.cards.firstIndex { $0.id == d }!].text = "typed" }
  a.store.deleteBoard(id)
  await sync(a, b)
  let kept = try #require(b.store.rescue(id))
  #expect(by(b, kept, d) == ["Ben", "Ada"])
}

@MainActor @Test func cardsFromBeforeByGetNoneByAnEditOrTheUndoOfADeleteAndNothingToPushForIt() async {
  let server = FakeServer(), old = named("", server), c = newID()
  let id = old.store.createBoard(title: "Plans", contents: board([card(c, 0, 0)]))
  await sync(old)
  let b = named("Ben", server, old.store.invite)
  await sync(b)
  #expect(b.store.pending.isEmpty)
  let before = b.store.board(id)
  b.edit(id) { $0.cards = [] }
  b.edit(id) { $0 = before }
  #expect(b.store.pending.isEmpty)
  b.edit(id) { $0.cards[0].color = 3 }
  #expect(b.store.pending.count == 1 && by(b, c) == [nil])
}

/// The older app's records are as its `apply` wrote them: an edit over the whole record, a bare marker, and a whole
/// record for an undo.
@MainActor @Test func anAppFromBeforeByKeepsItInWhatItEditsAndWithoutItInWhatItMakesDeletesOrBringsBackEndsTheSame() async throws {
  let server = FakeServer(), a = named("Ada", server), c = newID(), d = newID(), e = newID(), n = newID()
  let id = a.store.createBoard(title: "Plans", contents: board([card(c, 0, 0), card(d, 0, 96), card(e, 0, 192)]))
  await sync(a)
  var old = named("", server, a.store.invite)
  await sync(old)
  /// The older app started again on its stored state with `current` as `id`'s.
  func write(_ records: [String: Record]) throws {
    var state = old.store.state
    for (id, r) in records {
      var s = state.records[id] ?? StoredRecord(base: nil, version: 0, current: r)
      s.current = r
      state.records[id] = s
    }
    old = Device(server, state: try JSONDecoder().decode(SpaceState.self, from: JSONEncoder().encode(state)))
  }
  var typed = old.store.state.records[c]!.current, whole = old.store.state.records[e]!.current
  typed["text"] = .string("theirs")
  whole["by"] = nil
  try write([c: typed, d: .marker("card"), e: .marker("card"), n: whole])
  a.edit(id) { $0.cards[$0.cards.firstIndex { $0.id == c }!].color = 4 }
  await sync(old, a, old)
  try write([e: whole])
  await sync(old, a, old)
  #expect(a.store.pending.isEmpty && old.store.pending.isEmpty)
  #expect(a.store.state.records.mapValues(\.current) == old.store.state.records.mapValues(\.current))
  #expect(by(a, c, d, e, n) == ["Ada", nil, nil, nil])
  #expect(a.store.board(id).card(c)?.text == "theirs" && a.store.board(id).card(c)?.color == 4)
}
