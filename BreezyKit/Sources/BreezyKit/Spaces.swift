import Foundation

/// A device's groups of boards: its own, which never sync, and one per space it joined, each a
/// store with its own file and engine; see the spaces design.
@MainActor public final class Spaces {
  public static let localName = "On this device"
  public static let unnamed = "Shared Space"

  /// A store, the file it is saved to and the engine that syncs it.
  @MainActor public final class Group {
    public let store: Store
    public let engine: SyncEngine
    let file: StoreFile
    /// The space's live layer, once its server names a relay.
    public internal(set) var live: Live?

    init(store: Store, engine: SyncEngine, file: StoreFile) {
      self.store = store
      self.engine = engine
      self.file = file
    }

    /// Nil for On this device.
    public var space: String? { store.state.space }
    public var name: String { space == nil ? Spaces.localName : store.name ?? Spaces.unnamed }
    /// What the list says of `board`.
    public func news(on board: String) -> String? { store.news(on: board, held: live?.taken ?? []) }
  }

  public let directory: URL
  public private(set) var local: Group!
  public private(set) var spaces: [Group] = []
  /// Store files that could not be read, moved aside so that nothing writes over them.
  public private(set) var unreadable: [URL] = []
  /// After a change to what a group's boards show, with the boards concerned and whether it came from the server.
  public var onChange: ((Group, Set<String>, Bool) -> Void)?
  public var onStatus: ((Group) -> Void)?
  /// A store file that could not be written.
  public var onError: ((Error) -> Void)?
  /// Called before merging, so that edits not yet in a store get there first.
  public var flushLocal: (() -> Void)?
  /// This device as others in its spaces see it.
  public var me: Person { didSet { for g in spaces { g.live?.me = me } } }
  /// After a group's live layer appears, goes, or hears something.
  public var onLive: ((Group) -> Void)?
  /// The relay refused holds the group's live layer asked for.
  public var onRefused: ((Group, Set<String>) -> Void)?
  /// An undo or redo of a name found it changed by someone else since, and left it.
  public var onStepLost: (() -> Void)?
  private var histories: [String: BoardHistory] = [:]
  private let transport: ((SpaceState, SpaceKeys) -> Transport?)?
  private let socket: (@MainActor (URL) -> LiveSocket)?
  private let peerTransport: (@MainActor () -> PeerTransport)?
  /// The clocks every engine and live layer gets.
  private let now: () -> Date
  private let uptime: () -> Double
  private let schedule: Schedule

  /// The groups in `directory`/Spaces, after moving a store from before spaces, `directory`/space.json, among them.
  public init(
    directory: URL, me: Person = Person(device: newID(), name: ""), transport: ((SpaceState, SpaceKeys) -> Transport?)? = nil,
    socket: (@MainActor (URL) -> LiveSocket)? = nil, peerTransport: (@MainActor () -> PeerTransport)? = nil,
    now: @escaping () -> Date = Date.init, uptime: @escaping () -> Double = systemUptime, schedule: @escaping Schedule = afterOnMain
  ) throws {
    self.directory = directory.appendingPathComponent("Spaces")
    self.me = me
    self.transport = transport
    self.socket = socket
    self.peerTransport = peerTransport
    self.now = now
    self.uptime = uptime
    self.schedule = schedule
    let old = StoreFile(url: directory.appendingPathComponent("space.json"))
    if let state = try old.load() {
      let target = file(for: state.space)
      if try target.load() == nil { try target.saveNow(state) }
      try FileManager.default.removeItem(at: old.url)
    }
    local = make(Store(state: try read(file(for: nil)) ?? SpaceState()))
    let urls = (try? FileManager.default.contentsOfDirectory(at: self.directory, includingPropertiesForKeys: nil)) ?? []
    for url in urls.sorted(by: { $0.path < $1.path }) where url.pathExtension == "json" && url.lastPathComponent != "local.json" {
      if let state = try read(StoreFile(url: url)), state.space != nil { spaces.append(make(Store(state: state))) }
    }
  }

  /// Nil for a file that does not decode, after moving it aside.
  private func read(_ file: StoreFile) throws -> SpaceState? {
    do {
      return try file.load()
    } catch is DecodingError {
      let aside = file.url.appendingPathExtension("\(newID()).unreadable")
      try FileManager.default.moveItem(at: file.url, to: aside)
      unreadable.append(aside)
      return nil
    }
  }

  private func file(for space: String?) -> StoreFile {
    StoreFile(url: directory.appendingPathComponent("\(space ?? "local").json"))
  }

  private func make(_ store: Store) -> Group {
    let engine = transport.map { SyncEngine(store: store, now: now, clock: steady(uptime), transport: $0, schedule: schedule) }
      ?? SyncEngine(store: store, now: now, clock: steady(uptime), schedule: schedule)
    let g = Group(store: store, engine: engine, file: file(for: store.state.space))
    let file = g.file
    store.maker = { [weak self] in self?.me.name ?? "" }
    store.onDirty = { [weak store] in
      guard let store else { return }
      file.scheduleSave { store.state }
    }
    store.onChange = { [weak self, weak g] boards, remote in
      guard let self, let g else { return }
      for b in boards where g.store.title(of: b) == nil { histories[b] = nil }
      if !remote { g.engine.changed() }
      onChange?(g, boards, remote)
    }
    var failing = false
    engine.onStatus = { [weak self, weak g] status in
      guard let self, let g else { return }
      // the server answers again, so the network is back: the relay is tried now, not at its back-off's end (#523)
      if failing, status.state == .synced { g.live?.check() }
      failing = status.unreached
      onStatus?(g)
    }
    engine.flushLocal = { [weak self] in self?.flushLocal?() }
    engine.onRelay = { [weak self, weak g] relay in
      guard let self, let g else { return }
      setRelay(relay, for: g)
    }
    engine.onPushing = { [weak g] in g?.live?.pushing() }
    engine.persist = { [weak store] in
      guard let store else { return }
      file.save(store.state, wait: true)
    }
    engine.onPushed = { [weak g] in g?.live?.sendPushed($0) }
    engine.onPulled = { [weak g] in g?.live?.noteCursor($0, epoch: g?.store.state.epoch) }
    file.onError = { [weak self] in self?.onError?($0) }
    engine.noteStoredRelay()
    return g
  }

  /// Replaces the group's live layer with one on `relay`, or none.
  private func setRelay(_ relay: String?, for g: Group) {
    guard relay != g.live?.relay else { return }
    g.live?.close()
    g.live = nil
    if let relay, let space = g.space, let keys = try? SpaceKeys(state: g.store.state) {
      let transport = peerTransport?()
      // its timeouts run on uptime: a wall clock set back would keep a dead socket for as long
      let live = socket.map {
        Live(relay: relay, space: space, keys: keys, me: me, socket: $0, now: steady(uptime), uptime: uptime, schedule: schedule, transport: transport)
      } ?? Live(relay: relay, space: space, keys: keys, me: me, now: steady(uptime), uptime: uptime, schedule: schedule, transport: transport)
      live.onPushed = { [weak g] version, pushed in
        // a repeat of what this device has already
        guard let g, pushed != nil || version > g.store.state.cursor else { return }
        Task {
          if let pushed, await g.engine.receivePushed(pushed) { return }
          await g.engine.sync()
        }
      }
      live.onChange = { [weak self, weak g] in
        guard let self, let g else { return }
        onLive?(g)
      }
      live.onRefused = { [weak self, weak g] ids in
        guard let self, let g else { return }
        onRefused?(g, ids)
      }
      live.onLeft = { [weak g] in
        guard let g else { return }
        Task { await g.engine.sync() }
      }
      live.onWelcome = { [weak g] in g?.engine.retryNow(changed: false) }
      // a refused token is the server's to report: its 401 shows "Not in this space any more"
      live.onUnauthorized = { [weak g] in
        guard let g else { return }
        Task { await g.engine.sync() }
      }
      g.live = live
    }
    onLive?(g)
  }

  /// On this device first, then the spaces by name, as Finder orders them but with names alike but for case tied, then
  /// by space id.
  public var groups: [Group] {
    [local] + spaces.sorted { a, b in
      let fold = { (g: Group) in g.name.folding(options: [.caseInsensitive, .widthInsensitive], locale: .current) }
      let order = fold(a).compare(fold(b), options: .numeric, locale: .current)
      return order == .orderedSame ? a.space! < b.space! : order == .orderedAscending
    }
  }

  public func group(of board: String) -> Group? { groups.first { $0.store.title(of: board) != nil } }

  /// Board `id`'s undo steps, kept until it is deleted, moved or gone with its space.
  public func history(of id: String) -> BoardHistory {
    if let h = histories[id] { return h }
    let h = BoardHistory()
    histories[id] = h
    return h
  }

  /// Names board `id` `title`, a step of `history`, the board's shown where its person did it.
  public func renameBoard(_ id: String, _ title: String, in history: BoardHistory?) {
    guard let old = group(of: id)?.store.title(of: id) else { return }
    let set = { [weak self] (t: String) -> Void in self?.group(of: id)?.store.renameBoard(id, t) }
    set(title)
    history?.record("Rename Board", from: old, to: title, value: { [weak self] in self?.group(of: id)?.store.title(of: id) }, set: set,
                    lost: { [weak self] in self?.onStepLost?() })
  }

  /// Names the space of `group` `name`, a step of `history` too.
  public func rename(_ group: Group, _ name: String, in history: BoardHistory?) {
    guard let space = group.space else { return }
    let old = group.store.name, set = { [weak self] (n: String) -> Void in self?.group(space: space)?.store.rename(n) }
    set(name)
    // one whose name hasn't come yet has none to go back to
    if let old { history?.record("Rename Space", from: old, to: name, value: { [weak self] in self?.group(space: space)?.store.name }, set: set,
                    lost: { [weak self] in self?.onStepLost?() }) }
  }

  public func group(space: String) -> Group? { spaces.first { $0.space == space } }

  /// A new empty space on `server` named `name`.
  @discardableResult
  public func newSpace(server: String, name: String) -> Group {
    let store = Store()
    store.startSyncing(server: server)
    store.rename(name)
    return adopt(store)
  }

  /// `invite`'s space: the group already joined, or a new one.
  @discardableResult
  public func join(_ invite: Invite) -> Group {
    if let g = group(space: invite.space) { return g }
    let store = Store()
    store.join(invite)
    return adopt(store)
  }

  private func adopt(_ store: Store) -> Group {
    let g = make(store)
    spaces.append(g)
    g.file.save(store.state)
    return g
  }

  /// Forgets `group`'s space on this device: its file goes and its store stops saving. The server keeps it.
  public func leave(_ group: Group) {
    guard group !== local else { return }
    spaces.removeAll { $0 === group }
    for b in group.store.boards { histories[b.id] = nil }
    group.store.onDirty = nil
    group.store.onChange = nil
    group.engine.onStatus = nil
    group.live?.close()
    group.live = nil
    group.file.remove()
  }

  /// Board `id` copied into `target` with new ids, then deleted where it was once the copy is on
  /// disk. Nil when the copy cannot be written: the board stays where it was, and the copy too.
  public func move(_ id: String, to target: Group) -> String? {
    guard let source = group(of: id), source !== target, let title = source.store.title(of: id) else { return nil }
    var b = source.store.board(id)
    for i in b.cards.indices { b.cards[i].id = newID() }
    for i in b.lanes.indices { b.lanes[i].id = newID() }
    let new = target.store.createBoard(title: title, contents: b)
    do {
      try target.file.saveNow(target.store.state)
    } catch {
      onError?(error)
      return nil
    }
    source.store.deleteBoard(id)
    return new
  }

  /// A cycle for every space, each on its own. When `polling`, a space whose live layer is connected waits 30 s
  /// between cycles, as its relay announces what others push, unless its last cycle failed: nothing else retries its
  /// own. `now` is on the engines' clock.
  public func syncAll(polling: Bool = false, now: Date? = nil) {
    for g in spaces {
      if polling, g.live?.connected == true, g.engine.failures == 0, let last = g.engine.lastSynced, (now ?? g.engine.clock()) < last.addingTimeInterval(30) { continue }
      Task { await g.engine.sync() }
    }
  }

  /// The network may have changed, as when the app becomes active, or did (`changed`), as when it comes back or the Mac
  /// wakes: every space syncs now and checks its relay.
  public func retryAll(changed: Bool = false) {
    for g in spaces {
      g.engine.retryNow()
      g.live?.check(changed: changed)
    }
  }

  /// Writes every group's file before returning.
  public func saveNow() {
    for g in groups { g.file.save(g.store.state, wait: true) }
  }
}
