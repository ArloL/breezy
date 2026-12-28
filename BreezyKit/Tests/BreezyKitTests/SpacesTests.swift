import Foundation
import Testing
@testable import BreezyKit

private func tempDirectory() -> URL { FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString) }

/// A fake server per space, made on first use.
final class Servers {
  var bySpace: [String: FakeServer] = [:]

  func server(_ space: String) -> FakeServer {
    if let s = bySpace[space] { return s }
    let s = FakeServer()
    bySpace[space] = s
    return s
  }

  func transport(_ state: SpaceState, _ keys: SpaceKeys) -> Transport? { FakeTransport(server(state.space!)) }
}

@MainActor @Test func aStoreFromBeforeSpacesBecomesItsSpace() throws {
  let dir = tempDirectory()
  let old = Store()
  old.startSyncing(server: testServer)
  let id = old.createBoard(title: "Plans")
  old.advance(to: 7)
  try StoreFile(url: dir.appendingPathComponent("space.json")).saveNow(old.state)
  let spaces = try Spaces(directory: dir)
  #expect(!FileManager.default.fileExists(atPath: dir.appendingPathComponent("space.json").path))
  #expect(FileManager.default.fileExists(atPath: dir.appendingPathComponent("Spaces/\(old.state.space!).json").path))
  #expect(spaces.spaces.count == 1)
  #expect(spaces.spaces[0].store.state == old.state)
  #expect(spaces.group(of: id) === spaces.spaces[0])
  #expect(spaces.local.store.boards.isEmpty)
}

@MainActor @Test func aStoreThatNeverSyncedBecomesOnThisDevice() throws {
  let dir = tempDirectory()
  let old = Store()
  _ = old.createBoard(title: "Plans")
  try StoreFile(url: dir.appendingPathComponent("space.json")).saveNow(old.state)
  let spaces = try Spaces(directory: dir)
  #expect(spaces.spaces.isEmpty)
  #expect(spaces.local.store.boards.map(\.title) == ["Plans"])
  #expect(spaces.local.name == "On this device")
}

@MainActor @Test func anInterruptedMigrationRunsAgain() throws {
  let dir = tempDirectory()
  let old = Store()
  old.startSyncing(server: testServer)
  _ = old.createBoard(title: "Plans")
  try StoreFile(url: dir.appendingPathComponent("space.json")).saveNow(old.state)
  try StoreFile(url: dir.appendingPathComponent("Spaces/\(old.state.space!).json")).saveNow(old.state)
  let spaces = try Spaces(directory: dir)
  #expect(spaces.spaces.count == 1)
  #expect(spaces.spaces[0].store.boards.map(\.title) == ["Plans"])
}

@MainActor @Test func anOldStoreReappearingDoesNotOverwriteTheMigratedGroup() throws {
  let dir = tempDirectory()
  let old = Store()
  _ = old.createBoard(title: "Old")
  let new = Store()
  _ = new.createBoard(title: "New")
  try StoreFile(url: dir.appendingPathComponent("space.json")).saveNow(old.state)
  try StoreFile(url: dir.appendingPathComponent("Spaces/local.json")).saveNow(new.state)
  let spaces = try Spaces(directory: dir)
  #expect(spaces.local.store.boards.map(\.title) == ["New"])
  #expect(!FileManager.default.fileExists(atPath: dir.appendingPathComponent("space.json").path))
}

@MainActor @Test func spacesNamedAlikeAreOrderedBySpaceID() throws {
  let spaces = try Spaces(directory: tempDirectory())
  let a = spaces.newSpace(server: testServer, name: "abe")
  let b = spaces.newSpace(server: testServer, name: "Abe")
  let expected = [a, b].sorted { $0.space! < $1.space! }
  #expect(spaces.groups.dropFirst().map(\.space) == expected.map(\.space))
}

@MainActor @Test func groupsComeOnThisDeviceFirstThenSpacesByName() throws {
  let spaces = try Spaces(directory: tempDirectory())
  let zed = spaces.newSpace(server: testServer, name: "Zed")
  let abe = spaces.newSpace(server: testServer, name: "Abe")
  // enough that their ids, which are random, cannot put them in this order by chance
  for name in ["Yan", "Bob", "Xia", "Cid", "Wes", "Dee"] { _ = spaces.newSpace(server: testServer, name: name) }
  #expect(spaces.groups.map(\.name) == ["On this device", "Abe", "Bob", "Cid", "Dee", "Wes", "Xia", "Yan", "Zed"])
  let id = zed.store.createBoard(title: "Plans")
  #expect(spaces.group(of: id) === zed)
  #expect(spaces.group(space: abe.space!) === abe)
  #expect(zed.store.pending.map(\.id).contains(zed.space!))
}

@MainActor @Test func aSpaceComesBackFromItsFile() throws {
  let dir = tempDirectory()
  let spaces = try Spaces(directory: dir)
  let g = spaces.newSpace(server: testServer, name: "Work")
  let id = g.store.createBoard(title: "Plans")
  spaces.saveNow()
  let again = try Spaces(directory: dir)
  #expect(again.spaces.map(\.name) == ["Work"])
  #expect(again.group(of: id)?.space == g.space)
}

@MainActor @Test func anUnreadableSpaceFileIsSetAsideAndTheOthersOpen() throws {
  let dir = tempDirectory()
  let spaces = try Spaces(directory: dir)
  _ = spaces.newSpace(server: testServer, name: "Work")
  let id = spaces.local.store.createBoard(title: "Mine")
  spaces.saveNow()
  let broken = dir.appendingPathComponent("Spaces/broken.json")
  try Data("{\"records\":".utf8).write(to: broken)
  let again = try Spaces(directory: dir)
  #expect(again.spaces.map(\.name) == ["Work"])
  #expect(again.group(of: id) === again.local)
  #expect(again.unreadable.count == 1)
  #expect(try Data(contentsOf: again.unreadable[0]) == Data("{\"records\":".utf8))
  #expect(!FileManager.default.fileExists(atPath: broken.path))
}

@MainActor @Test func anUnreadableLocalFileIsSetAsideAndTheSpacesOpen() throws {
  let dir = tempDirectory()
  let spaces = try Spaces(directory: dir)
  _ = spaces.newSpace(server: testServer, name: "Work")
  spaces.saveNow()
  try Data("not json".utf8).write(to: dir.appendingPathComponent("Spaces/local.json"))
  let again = try Spaces(directory: dir)
  #expect(again.spaces.map(\.name) == ["Work"])
  #expect(again.local.store.boards.isEmpty)
  #expect(again.unreadable.map { $0.lastPathComponent.hasPrefix("local.json") } == [true])
  #expect(try Data(contentsOf: again.unreadable[0]) == Data("not json".utf8))
}

@MainActor @Test func joiningASpaceAlreadyJoinedGivesItsGroup() throws {
  let spaces = try Spaces(directory: tempDirectory())
  let invite = Invite(server: testServer, space: newID(), secret: Base64URL.encode(randomBytes(32)), name: "Ours")
  let g = spaces.join(invite)
  #expect(g.name == "Ours")
  #expect(spaces.join(invite) === g)
  #expect(spaces.spaces.count == 1)
}

@MainActor @Test func leavingRemovesTheFileForGood() async throws {
  let dir = tempDirectory()
  let spaces = try Spaces(directory: dir)
  let g = spaces.newSpace(server: testServer, name: "Work")
  _ = g.store.createBoard(title: "Plans")
  spaces.leave(g)
  try await eventually { !FileManager.default.fileExists(atPath: dir.appendingPathComponent("Spaces/\(g.space!).json").path) }
  #expect(spaces.spaces.isEmpty)
  #expect(try Spaces(directory: dir).spaces.isEmpty)
}

@MainActor @Test func movingABoardCopiesItWithNewIDsAndDeletesTheOriginal() throws {
  let dir = tempDirectory()
  let spaces = try Spaces(directory: dir)
  let work = spaces.newSpace(server: testServer, name: "Work")
  let lane = Lane(id: "l", x: 0, y: 0, w: 480, h: 720, title: "Doing")
  let id = work.store.createBoard(title: "Plans", contents: board([card("a", 0, 0, "first"), card("b", 0, 0, "second")], [lane]))
  settle(work.store)
  guard let new = spaces.move(id, to: spaces.local) else { Issue.record("no move"); return }
  let moved = spaces.local.store.board(new)
  #expect(spaces.local.store.title(of: new) == "Plans")
  #expect(moved.cards.map(\.text) == ["first", "second"])
  #expect(moved.lanes.map(\.title) == ["Doing"])
  #expect(Set(moved.cards.map(\.id) + moved.lanes.map(\.id) + [new]).isDisjoint(with: ["a", "b", "l", id]))
  #expect(work.store.title(of: id) == nil)
  #expect(Set(work.store.pending.map(\.id)) == [id, "a", "b", "l"])
  let onDisk = try StoreFile(url: dir.appendingPathComponent("Spaces/local.json")).load()
  #expect(onDisk?.records[new] != nil)
}

@MainActor @Test func aMoveThatCannotBeWrittenLeavesTheBoardWhereItWas() throws {
  let dir = tempDirectory()
  let spaces = try Spaces(directory: dir)
  let work = spaces.newSpace(server: testServer, name: "Work")
  let id = spaces.local.store.createBoard(title: "Plans")
  spaces.saveNow()
  let folder = dir.appendingPathComponent("Spaces").path
  try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder)
  defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder) }
  var failed = false
  spaces.onError = { _ in failed = true }
  #expect(spaces.move(id, to: work) == nil)
  #expect(failed)
  #expect(spaces.local.store.title(of: id) == "Plans")
}

@MainActor @Test func aDeviceInTwoSpacesMovingBoardsEndsLikeEachSpace() async throws {
  let servers = Servers()
  let a = try Spaces(directory: tempDirectory(), transport: servers.transport)
  let x = a.newSpace(server: testServer, name: "X")
  let y = a.newSpace(server: testServer, name: "Y")
  for (g, t) in [(x, "x"), (y, "y")] {
    for n in 0..<3 { _ = g.store.createBoard(title: "\(t)\(n)", contents: board([card(newID(), 0, 0, t)])) }
  }
  await x.engine.sync()
  await y.engine.sync()
  let b = Device(servers.server(x.space!), joining: x.store.invite!)
  let c = Device(servers.server(y.space!), joining: y.store.invite!)
  await b.engine.sync()
  await c.engine.sync()
  var rng = SplitMix(state: 7)
  for _ in 0..<200 {
    switch Int.random(in: 0..<6, using: &rng) {
    case 0:
      let from = Bool.random(using: &rng) ? x : y
      if let id = from.store.boards.randomElement(using: &rng)?.id { _ = a.move(id, to: from === x ? y : x) }
    case 1: await x.engine.sync()
    case 2: await y.engine.sync()
    case 3: await b.engine.sync()
    case 4: await c.engine.sync()
    default:
      let d = Bool.random(using: &rng) ? b : c
      let row = Double(Int.random(in: 0..<20, using: &rng)) * 24
      if let id = d.store.boards.randomElement(using: &rng)?.id { d.edit(id) { _ = $0.addCard(x: 0, y: row) } }
    }
  }
  for _ in 0..<3 { for e in [x.engine, y.engine, b.engine, c.engine] { await e.sync() } }
  for (g, d) in [(x, b), (y, c)] {
    #expect(g.store.pending.isEmpty && d.store.pending.isEmpty)
    #expect(g.store.boards.map(\.id) == d.store.boards.map(\.id))
    for board in g.store.boards { #expect(g.store.board(board.id) == d.store.board(board.id)) }
  }
}

@MainActor private func liveSpaces(_ servers: Servers, _ relay: FakeRelay, dir: URL = tempDirectory()) throws -> Spaces {
  try Spaces(directory: dir, me: Person(device: newID(), name: "Ana"), transport: servers.transport, socket: { relay.connect($0) })
}

@MainActor @Test func aSpacesLiveLayerComesBackAtLaunchBeforeAnySync() async throws {
  let servers = Servers(), relay = FakeRelay(), dir = tempDirectory()
  let spaces = try liveSpaces(servers, relay, dir: dir)
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  spaces.saveNow()
  let again = try liveSpaces(servers, relay, dir: dir)
  #expect(again.spaces.first?.live?.relay == "wss://relay.example/")
}

@MainActor @Test func aRelayGivesTheSpaceALiveLayer() async throws {
  let servers = Servers(), relay = FakeRelay()
  let spaces = try liveSpaces(servers, relay)
  var heard = 0
  spaces.onLive = { _ in heard += 1 }
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  #expect(g.live?.relay == "wss://relay.example/")
  #expect(g.live?.space == g.space)
  #expect(heard >= 1)
  spaces.me = Person(device: spaces.me.device, name: "Ana Lima")
  #expect(g.live?.me.name == "Ana Lima")
  servers.server(g.space!).relay = nil
  await g.engine.sync()
  #expect(g.live == nil)
}

private let copyID = "local.breezy.r597"

@Test(arguments: [
  (installedBundleID, [:], .installed), (installedBundleID, ["ApplePersistenceIgnoreState": "YES"], .installed),
  (installedBundleID, ["BreezyBoard": "/tmp/b.breezy"], .fresh), (installedBundleID, ["BreezyControl": "18570"], .fresh),
  (installedBundleID, ["BreezyStore": "/tmp/s", "BreezyControl": "18570"], .given("/tmp/s")),
  (copyID, [:], .fresh), (copyID, ["ApplePersistenceIgnoreState": "YES"], .fresh), (copyID, ["BreezyDirect": "any"], .fresh),
  (copyID, ["BreezyStore": "/tmp/s"], .given("/tmp/s")), (nil, [:], .fresh),
] as [(String?, [String: String], StorePlace)])
func onlyTheInstalledAppOpensItsStore(_ bundleID: String?, _ arguments: [String: String], _ place: StorePlace) {
  #expect(storePlace(bundleID: bundleID) { arguments[$0] } == place)
}

@Test func onlyReleaseBuildsHaveTheInstalledAppsID() throws {
  let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  let project = try String(contentsOf: root.appendingPathComponent("project.yml"), encoding: .utf8)
  let app = try #require(project.components(separatedBy: "\n  Breezy:\n").dropFirst().first?.components(separatedBy: "\n  BreezyReference:\n").first)
  func id(_ settings: Substring?) -> String? {
    settings?.split(separator: "\n").first { $0.contains("PRODUCT_BUNDLE_IDENTIFIER: ") }?.components(separatedBy: ": ").last
  }
  let debug = try #require(app.range(of: "\n        Debug:\n"))
  #expect(id(app[..<debug.lowerBound]) == installedBundleID)
  #expect(id(app[debug.upperBound...]) == "local.breezy.debug")
}

@MainActor @Test(arguments: [
  (installedBundleID, [:], 1), (installedBundleID, ["ApplePersistenceIgnoreState": "YES"], 1),
  (installedBundleID, ["BreezyStore": "/tmp/s"], 0), (installedBundleID, ["BreezyBoard": "/tmp/b.breezy"], 0),
  (installedBundleID, ["BreezyControl": "18570"], 0), (installedBundleID, ["BreezyStore": "/tmp/s", "BreezyControl": "18570"], 0),
  (installedBundleID, ["BreezyStore": "/tmp/s", "BreezyControl": "18570", "BreezyDirect": "any"], 1),
  (copyID, [:], 0), (copyID, ["BreezyStore": "/tmp/s"], 0), (copyID, ["BreezyDirect": "any"], 1),
] as [(String?, [String: String], Int)])
func aScriptedLaunchOrACopyBuildsNoDirectTransport(_ bundleID: String?, _ arguments: [String: String], _ built: Int) async throws {
  let servers = Servers(), relay = FakeRelay()
  var made = 0
  let make: @MainActor () -> PeerTransport = {
    made += 1
    return FakePeerTransport()
  }
  let spaces = try Spaces(
    directory: tempDirectory(), transport: servers.transport, socket: { relay.connect($0) },
    peerTransport: opensDirectChannels(bundleID: bundleID, { arguments[$0] }) ? make : nil)
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  #expect(g.live != nil)
  #expect(made == built)
}

@MainActor @Test func withoutARelayThereIsNoLiveLayer() async throws {
  let servers = Servers(), relay = FakeRelay()
  let spaces = try liveSpaces(servers, relay)
  let g = spaces.newSpace(server: testServer, name: "Work")
  await g.engine.sync()
  #expect(g.live == nil)
  let before = g.engine.lastSynced!
  spaces.syncAll(polling: true, now: before.addingTimeInterval(5))
  try await eventually { g.engine.lastSynced! > before }
}

@MainActor @Test func whileLiveIsConnectedPollingWaitsThirtySeconds() async throws {
  let servers = Servers(), relay = FakeRelay()
  let spaces = try liveSpaces(servers, relay)
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  g.live!.connect()
  relay.run()
  #expect(g.live!.connected)
  // after the welcome's catch-up
  await g.engine.sync()
  let before = g.engine.lastSynced!
  spaces.syncAll(polling: true, now: before.addingTimeInterval(10))
  try await Task.sleep(for: .milliseconds(100))
  #expect(g.engine.lastSynced == before)
  spaces.syncAll(polling: true, now: before.addingTimeInterval(30))
  try await eventually { g.engine.lastSynced! > before }
}

@MainActor @Test func aPollThirtySecondsOnGoesWhateverTheUptime() async throws {
  // just under a power of two, as a runner's uptime can be: adding 30 s there rounds, and the difference fell short of 30
  for i in 0..<30 {
    var ms = 486_000 + Double(i) * 11.37
    let servers = Servers(), relay = FakeRelay()
    let spaces = try Spaces(
      directory: tempDirectory(), me: Person(device: newID(), name: "Ana"), transport: servers.transport,
      socket: { relay.connect($0) }, uptime: { ms += 1; return ms })
    let g = spaces.newSpace(server: testServer, name: "Work")
    servers.server(g.space!).relay = "wss://relay.example/"
    await g.engine.sync()
    g.live!.connect()
    relay.run()
    await g.engine.sync()
    let before = g.engine.lastSynced!
    spaces.syncAll(polling: true, now: before.addingTimeInterval(30))
    try await eventually { g.engine.lastSynced! > before }
  }
}

@MainActor @Test func whileLiveIsConnectedAChangeMadeDuringABackOffIsPushedByTheFirstPollAfterIt() async throws {
  // feel's nightly of 2026-11-30, as web/test/spaces.test.ts has it
  var ms = 1_000_000.0, lose = false
  let servers = Servers(), relay = FakeRelay()
  let spaces = try Spaces(
    directory: tempDirectory(), me: Person(device: newID(), name: "Ana"),
    transport: { state, _ in
      let t = FakeTransport(servers.server(state.space!))
      t.losesAnswers = lose
      return t
    },
    socket: { relay.connect($0) }, uptime: { ms })
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  g.live!.connect()
  relay.run()
  await g.engine.sync()
  let id = g.store.createBoard(title: "Plans")
  lose = true
  await g.engine.sync()
  lose = false
  #expect(g.engine.failures == 1)
  g.store.deleteBoard(id)
  await g.engine.sync()
  #expect(!g.store.pending.isEmpty)
  ms += 10_000
  spaces.syncAll(polling: true)
  try await eventually { g.store.pending.isEmpty }
}

@MainActor @Test func withinTenSecondsOfTheServerAnsweringAgainAfterMinutesAChangeMadeMeanwhileIsPushed() async throws {
  // row F4, as web/test/spaces.test.ts has it
  var ms = 1_000_000.0, down = false
  let servers = Servers(), relay = FakeRelay()
  let spaces = try Spaces(
    directory: tempDirectory(), me: Person(device: newID(), name: "Ana"),
    transport: { state, _ in
      let t = FakeTransport(servers.server(state.space!))
      if down { t.failure = .unreachable }
      return t
    },
    socket: { relay.connect($0) }, uptime: { ms })
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  g.live!.connect()
  relay.run()
  await g.engine.sync()
  // the app's poll, every 5 s
  func poll() async {
    ms += 5000
    await g.engine.sync()
  }
  down = true
  _ = g.store.createBoard(title: "Plans")
  await g.engine.sync()
  for _ in 0..<40 { await poll() }
  #expect(g.engine.status.state == .unreachable)
  down = false
  var took = 0
  while !g.store.pending.isEmpty, took < 120 {
    await poll()
    took += 5
  }
  #expect(took <= 10, "pushed \(took) s after the server answered again")
}

@MainActor @Test func onceTheServerAnswersAgainARelayWaitingOutItsBackOffIsTriedAtOnce() async throws {
  // #523, as web/test/spaces.test.ts has it
  var ms = 1_000_000.0, down = false
  let servers = Servers(), relay = FakeRelay()
  // the relay's back-off never ends by itself here
  let spaces = try Spaces(
    directory: tempDirectory(), me: Person(device: newID(), name: "Ana"),
    transport: { state, _ in
      let t = FakeTransport(servers.server(state.space!))
      if down { t.failure = .unreachable }
      return t
    },
    socket: { relay.connect($0) }, uptime: { ms }, schedule: { _, _ in })
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  g.live!.connect()
  relay.run()
  await g.engine.sync()
  func poll() async {
    ms += 5000
    await g.engine.sync()
  }
  down = true
  relay.kick(relay.sockets[0], code: 1006)
  relay.run()
  await poll()
  #expect(g.engine.status.state == .unreachable)
  #expect(!g.live!.connected)
  let opened = relay.opened
  down = false
  await poll()
  await poll()
  #expect(g.engine.status.state == .synced)
  #expect(relay.opened == opened + 1)
  relay.run()
  #expect(g.live!.connected)
  // a cycle that follows a synced one asks nothing of the relay
  let pings = relay.pings
  ms += 30_000
  await poll()
  relay.run()
  #expect(relay.opened == opened + 1)
  #expect(relay.pings == pings)
}

@MainActor @Test func aPushIsAnnouncedAndAnnouncedPushesArePulledAtOnce() async throws {
  let servers = Servers(), relay = FakeRelay()
  let a = try liveSpaces(servers, relay), b = try liveSpaces(servers, relay)
  let ga = a.newSpace(server: testServer, name: "Work")
  servers.server(ga.space!).relay = "wss://relay.example/"
  await ga.engine.sync()
  let gb = b.join(ga.store.invite!)
  await gb.engine.sync()
  ga.live!.connect()
  gb.live!.connect()
  relay.run()
  let id = ga.store.createBoard(title: "Plans")
  await ga.engine.sync()
  relay.run()
  try await eventually { gb.store.title(of: id) == "Plans" }
}

@MainActor @Test func aPushSentAgainAfterItsAnswerWasLostRefusedAsHeldIsAnnouncedAsIfNew() async throws {
  // feel's nightly of 2026-11-30: b took a's board only at its own poll, as the push a sent again was refused
  var ms = 1_000_000.0, lose = false
  let servers = Servers(), relay = FakeRelay()
  let a = try Spaces(
    directory: tempDirectory(), me: Person(device: newID(), name: "Ana"),
    transport: { state, _ in
      let t = FakeTransport(servers.server(state.space!))
      t.losesAnswers = lose
      return t
    },
    socket: { relay.connect($0) }, uptime: { ms })
  let b = try liveSpaces(servers, relay)
  let ga = a.newSpace(server: testServer, name: "Work")
  let server = servers.server(ga.space!)
  server.relay = "wss://relay.example/"
  await ga.engine.sync()
  let gb = b.join(ga.store.invite!)
  await gb.engine.sync()
  ga.live!.connect()
  gb.live!.connect()
  relay.run()
  // after the welcomes' catch-ups
  await ga.engine.sync()
  await gb.engine.sync()
  let id = ga.store.createBoard(title: "Plans")
  lose = true
  await ga.engine.sync()
  lose = false
  #expect(ga.engine.failures == 1)
  relay.run()
  server.pulls = []
  ms += 10_000
  await ga.engine.sync()
  #expect(ga.engine.failures == 0)
  relay.run()
  try await eventually { gb.store.title(of: id) == "Plans" }
  #expect(server.pulls.isEmpty)
}

@MainActor @Test func whatAPageSentAsItEndedInMidCardShowsAtTheOthersWithinASecondWithoutTheOldWordsInBetween() async throws {
  let servers = Servers(), relay = FakeRelay(), c = newID()
  let a = try liveSpaces(servers, relay), b = try liveSpaces(servers, relay)
  let ga = a.newSpace(server: testServer, name: "Work")
  let id = ga.store.createBoard(title: "Plans", contents: board([card(c, 0, 0, "at six")]))
  servers.server(ga.space!).relay = "wss://relay.example/"
  await ga.engine.sync()
  let gb = b.join(ga.store.invite!)
  await gb.engine.sync()
  ga.live!.connect()
  gb.live!.connect()
  relay.run()
  gb.live!.setPresence(board: id, selection: [])
  relay.run()
  try await Task.sleep(for: .milliseconds(100))
  ga.live!.hold([c])
  ga.live!.sendLive(board: id, items: [c: ["text": .string("no, at seven")]], caret: nil)
  try await eventually {
    relay.run()
    return gb.live!.overlay(on: id)[c] != nil
  }
  // as a page's last request, which it announces to nobody
  let page = Device(servers.server(ga.space!), joining: ga.store.invite!)
  await page.engine.sync()
  var seen: Set<String> = []
  let see = { _ = seen.insert(gb.live!.overlay(on: id)[c]?["text"]?.string ?? gb.store.board(id).cards[0].text) }
  b.onLive = { _ in see() }
  see()
  page.edit(id) { $0.cards[0].text = "no, at seven" }
  await page.engine.sync()
  ga.live!.close()
  relay.run()
  try await eventually { gb.store.board(id).cards[0].text == "no, at seven" }
  see()
  #expect(seen == ["no, at seven"])
  gb.live!.close()
}

@MainActor @Test func leavingASpaceClosesItsLiveLayer() async throws {
  let servers = Servers(), relay = FakeRelay()
  let spaces = try liveSpaces(servers, relay)
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  g.live!.connect()
  relay.run()
  spaces.leave(g)
  relay.run()
  #expect(relay.sockets.isEmpty)
}

@MainActor @Test func anAnnouncedPushWithItsRecordsIsTakenWithoutARequestAndWithAGapIsPulled() async throws {
  let servers = Servers(), relay = FakeRelay()
  let a = try liveSpaces(servers, relay), b = try liveSpaces(servers, relay)
  let ga = a.newSpace(server: testServer, name: "Work")
  let server = servers.server(ga.space!)
  server.relay = "wss://relay.example/"
  await ga.engine.sync()
  let gb = b.join(ga.store.invite!)
  await gb.engine.sync()
  ga.live!.connect()
  gb.live!.connect()
  relay.run()
  // after the welcomes' catch-ups
  await ga.engine.sync()
  await gb.engine.sync()
  let id = ga.store.createBoard(title: "Plans")
  server.pulls = []
  await ga.engine.sync()
  relay.run()
  try await eventually { gb.store.title(of: id) == "Plans" }
  #expect(server.pulls.isEmpty)
  gb.live!.close()
  relay.run()
  let id2 = ga.store.createBoard(title: "More")
  await ga.engine.sync()
  relay.run()
  let id3 = ga.store.createBoard(title: "Later")
  gb.live!.connect()
  relay.run()
  await ga.engine.sync()
  relay.run()
  try await eventually { gb.store.title(of: id2) == "More" }
  #expect(gb.store.title(of: id3) == "Later")
  #expect(!server.pulls.isEmpty)
}

@MainActor @Test func syncingAllWithoutPollingSyncsAConnectedSpaceAtOnceAndRetryingKeepsItsSocket() async throws {
  let servers = Servers(), relay = FakeRelay()
  let spaces = try liveSpaces(servers, relay)
  let g = spaces.newSpace(server: testServer, name: "Work")
  servers.server(g.space!).relay = "wss://relay.example/"
  await g.engine.sync()
  g.live!.connect()
  relay.run()
  await g.engine.sync()
  let before = g.engine.lastSynced!, socket = relay.sockets.first
  spaces.syncAll(now: before.addingTimeInterval(10))
  try await eventually { g.engine.lastSynced! > before }
  spaces.retryAll()
  relay.run()
  #expect(relay.sockets.count == 1 && relay.sockets.first === socket)
}

@MainActor @Test func anAnnouncedVersionThisDeviceHasIsNotPulledAndANewerOneIs() async throws {
  let servers = Servers(), relay = FakeRelay()
  let spaces = try liveSpaces(servers, relay)
  let g = spaces.newSpace(server: testServer, name: "Work")
  let server = servers.server(g.space!)
  server.relay = "wss://relay.example/"
  await g.engine.sync()
  g.live!.connect()
  relay.run()
  await g.engine.sync()
  server.pulls = []
  g.live!.onPushed?(g.store.state.cursor, nil)
  try await Task.sleep(for: .milliseconds(100))
  #expect(server.pulls.isEmpty)
  g.live!.onPushed?(g.store.state.cursor + 1, nil)
  try await eventually { !server.pulls.isEmpty }
}

@MainActor @Test func aBoardAndItsCardsMovedIntoASpaceAreByThisDeviceAsItIsNamedThenAndByNobodyOnceBackAmongItsOwn() throws {
  let spaces = try Spaces(directory: tempDirectory(), me: Person(device: newID(), name: "Ada")), work = spaces.newSpace(server: testServer, name: "Work")
  func by(_ g: Spaces.Group, _ id: String) -> [String?] {
    ([id] + g.store.board(id).cards.map(\.id)).map { g.store.state.records[$0]!.current["by"]?.string }
  }
  let id = spaces.local.store.createBoard(title: "Plans", contents: board([card("a", 0, 0)]))
  #expect(by(spaces.local, id) == [nil, nil])
  let there = try #require(spaces.move(id, to: work))
  #expect(by(work, there) == ["Ada", "Ada"])
  spaces.me.name = "Ada L."
  #expect(by(work, work.store.createBoard(title: "More", contents: board([card("b", 0, 0)]))) == ["Ada L.", "Ada L."])
  #expect(by(work, there) == ["Ada", "Ada"])
  #expect(by(spaces.local, try #require(spaces.move(there, to: spaces.local))) == [nil, nil])
}
