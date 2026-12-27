#if DEBUG
import AppKit
import BreezyKit
import Network

/// -BreezyControl <port>, in Debug builds only: scenarios drive this app as a device, one JSON command a line on 127.0.0.1:<port>, each
/// answered with one line, `reply` or `error`. Input goes to the board window as events, as the self-tests send it;
/// points are the board's screen points, from the top left of what the window shows. See scenarios/mac.ts.
@MainActor final class Control {
  private static var listener: NWListener?
  private static var pressed = false

  static func start(port: UInt16) {
    let params = NWParameters.tcp
    params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
    guard let l = try? NWListener(using: params) else { return print("control: cannot listen on \(port)") }
    l.newConnectionHandler = { c in
      c.start(queue: .main)
      receive(c, Data())
    }
    l.start(queue: .main)
    listener = l
  }

  private nonisolated static func receive(_ c: NWConnection, _ buffer: Data) {
    c.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { data, _, done, error in
      var buffer = buffer + (data ?? Data())
      while let nl = buffer.firstIndex(of: 10) {
        let line = buffer[buffer.startIndex..<nl]
        buffer = Data(buffer[buffer.index(after: nl)...])
        let answer = MainActor.assumeIsolated { handle(Data(line)) }
        c.send(content: answer + Data([10]), completion: .idempotent)
      }
      if done || error != nil { return c.cancel() }
      receive(c, buffer)
    }
  }

  private static func handle(_ line: Data) -> Data {
    var answer: [String: JSONValue]
    do {
      answer = ["reply": try run(try JSONDecoder().decode(Command.self, from: line))]
    } catch {
      answer = ["error": .string("\(error)")]
    }
    // keys sorted, so that the same scene is the same line
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    return (try? encoder.encode(JSONValue.object(answer))) ?? Data("{}".utf8)
  }

  struct Failure: Error, CustomStringConvertible {
    let description: String
  }

  /// What a command line may hold.
  struct Command: Decodable {
    var cmd: String
    var link, board, title, phase, kind, chars, text, html: String?
    var x, y: Double?
    var code, clicks, colour: Int?
    var shift, option, atEnd, command: Bool?

    func need<T>(_ v: T?, _ name: String) throws -> T {
      guard let v else { throw Failure(description: "\(cmd) needs \(name)") }
      return v
    }
  }

  private static var window: BoardWindowController? {
    Library.shared.documents.compactMap(\.windowController).first
  }

  private static func run(_ c: Command) throws -> JSONValue {
    let lib = Library.shared!
    switch c.cmd {
    case "join":
      guard let invite = Invite(link: try c.need(c.link, "link")) else { throw Failure(description: "not an invite link") }
      (NSApp.delegate as! AppDelegate).join(invite)
    case "boards":
      return .array(lib.spaces.spaces.flatMap { $0.store.boards.map { JSONValue.string($0.id) } })
    case "createBoard":
      // in the space joined, else on this device
      return .string((lib.spaces.spaces.first ?? lib.spaces.local).store.createBoard(title: try c.need(c.title, "title")))
    case "open":
      let id = try c.need(c.board, "board")
      guard let wc = lib.open(id, in: lib.documents.first { $0.boardID == id }?.windowController) else { throw Failure(description: "no such board") }
      // as wide as the browsers' boards; joining opened the list
      wc.listShown = false
      wc.resize(board: NSSize(width: 1200, height: 800))
    case "pointer": try pointer(c)
    case "key":
      guard let wc = window, let w = wc.window else { throw Failure(description: "no board open") }
      let chars = try c.need(c.chars, "chars")
      var mods: NSEvent.ModifierFlags = []
      if c.shift == true { mods.insert(.shift) }
      // arrows and ⌦, which the text system binds by their function-key characters
      let function = chars.unicodeScalars.first.map { (0xF700...0xF8FF).contains($0.value) } ?? false
      if c.command == true {
        mods.insert(.command)
        // the menu's action along the window's responder chain, then its delegate, the app and the app's delegate, as
        // AppKit does for the key window, which nobody makes key; an item with no target, or one its target greys out,
        // does nothing
        if let item = menuItem(chars, mods, in: NSApp.mainMenu!), let action = item.action {
          var targets: [AnyObject] = []
          for r in sequence(first: w.firstResponder, next: { $0?.nextResponder }) { if let r { targets.append(r) } }
          targets += [w.delegate as AnyObject?, NSApp, NSApp.delegate as AnyObject?].compactMap { $0 }
          guard let target = targets.first(where: { $0.responds(to: action) }),
            (target as? NSMenuItemValidation)?.validateMenuItem(item) ?? (target as? NSUserInterfaceValidations)?.validateUserInterfaceItem(item) ?? true
          else { return .object(["disabled": .bool(true)]) }
          _ = NSApp.sendAction(action, to: target, from: item)
          return .null
        }
        if !function { throw Failure(description: "no menu item for ⌘\(chars)") }
      }
      if function { mods.formUnion(c.code.map { (123...126).contains($0) } == true ? [.function, .numericPad] : .function) }
      let e = NSEvent.keyEvent(
        with: .keyDown, location: w.mouseLocationOutsideOfEventStream, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: w.windowNumber, context: nil, characters: chars, charactersIgnoringModifiers: chars, isARepeat: false,
        keyCode: UInt16(try c.need(c.code, "code")))!
      w.sendEvent(e)
    case "status":
      return .array(lib.statusLines.map(JSONValue.string) + lib.spaces.spaces.map { .string("live: \($0.live?.connected == true ? "connected" : "not connected"), pending \($0.store.pending.count)") })
    case "colour":
      // as the Board menu picks it
      guard let canvas = window?.board?.canvas else { throw Failure(description: "no board open") }
      canvas.setColor(try c.need(c.colour, "colour"))
    case "newLane":
      // the toolbar's New Lane: right of the last one made while that is seen, else in the open spot nearest the middle of the view
      guard let wc = window else { throw Failure(description: "no board open") }
      wc.newLane(nil)
    case "type":
      guard let tv = window?.window?.firstResponder as? NSTextView else { throw Failure(description: "nothing is being edited") }
      if c.atEnd == true { tv.moveToEndOfDocument(nil) }
      tv.insertText(try c.need(c.text, "text"), replacementRange: NSRange(location: NSNotFound, length: 0))
    case "pasteboard":
      // the system's, which every app shares, as a person copies and pastes between them
      let pb = NSPasteboard.general
      if let html = c.html {
        let text = try c.need(c.text, "text")
        pb.clearContents()
        pb.setString(html, forType: .html)
        pb.setString(text, forType: .string)
      }
      return .object(["text": .string(pb.string(forType: .string) ?? ""), "html": .string(pb.string(forType: .html) ?? "")])
    case "scene":
      guard let wc = window else { return .null }
      return try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(wc.canvas.core.scene))
    case "flight":
      guard let wc = window else { return .null }
      return try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(wc.canvas.core.flight.recording()))
    case "editor":
      guard let wc = window, let tv = wc.window?.firstResponder as? EditorTextView else { return .null }
      return editor(wc, tv)
    default: throw Failure(description: "unknown command \(c.cmd)")
    }
    return .null
  }

  private static func menuItem(_ key: String, _ mods: NSEvent.ModifierFlags, in menu: NSMenu) -> NSMenuItem? {
    for item in menu.items {
      if let sub = item.submenu, let found = menuItem(key, mods, in: sub) { return found }
      if item.keyEquivalent == key && item.keyEquivalentModifierMask == mods { return item }
    }
    return nil
  }

  /// What the card editor draws, as scenarios/device.ts's `Editor` says: where AppKit puts the caret and each character
  /// for input methods, and each character's weight.
  private static func editor(_ wc: BoardWindowController, _ tv: EditorTextView) -> JSONValue {
    let clip = wc.scrollView.contentView
    let zoom = wc.scrollView.magnification
    let shown = wc.canvas.showing
    func canvasBox(_ d: NSRect) -> JSONValue {
      .object([
        "x": .number((d.minX - shown.minX) * zoom), "y": .number((d.minY - shown.minY) * zoom),
        "w": .number(d.width * zoom), "h": .number(d.height * zoom),
      ])
    }
    func box(_ r: NSRect) -> JSONValue { canvasBox(wc.canvas.convert(r, from: tv)) }
    func onScreen(_ range: NSRange) -> JSONValue {
      let r = tv.firstRect(forCharacterRange: range, actualRange: nil)
      guard let w = tv.window, r != .zero else { return .null }
      return box(tv.convert(w.convertFromScreen(r), from: nil))
    }
    let ns = tv.string as NSString
    let storage = tv.textStorage!
    var chars: [JSONValue] = [], weights: [JSONValue] = []
    for i in 0..<ns.length {
      chars.append(ns.character(at: i) == 10 ? .null : onScreen(NSRange(location: i, length: 1)))
      let font = storage.attribute(.font, at: i, effectiveRange: nil) as? NSFont
      weights.append(.number(font.map(cssWeight) ?? 0))
    }
    let origin = box(NSRect(origin: tv.textContainerOrigin, size: .zero))
    let size = clip.bounds.size
    let view: JSONValue = .object(["x": .number(0), "y": .number(0), "w": .number(size.width * zoom), "h": .number(size.height * zoom)])
    let card = wc.canvas.editing.flatMap { wc.canvas.shown.card($0.id) }.map { canvasBox(wc.canvas.doc(wc.canvas.drawnRect($0))) }
    return .object([
      "text": .string(tv.string), "at": .number(Double(tv.selectedRange().location)),
      "selected": .array([.number(Double(tv.selectedRange().location)), .number(Double(NSMaxRange(tv.selectedRange())))]),
      "caret": onScreen(NSRange(location: tv.selectedRange().location, length: 0)),
      "chars": .array(chars), "weights": .array(weights),
      "origin": origin, "line": .number(Typo.line * zoom),
      "view": view, "card": card ?? .null, "board": view,
    ])
  }

  /// A font's weight as CSS has it: 400 regular, 600 semibold.
  private static func cssWeight(_ f: NSFont) -> Double {
    let traits = f.fontDescriptor.object(forKey: .traits) as? [NSFontDescriptor.TraitKey: Any]
    let w = traits?[.weight] as? Double ?? 0
    let scale: [(NSFont.Weight, Double)] = [
      (.ultraLight, 100), (.thin, 200), (.light, 300), (.regular, 400), (.medium, 500), (.semibold, 600), (.bold, 700), (.heavy, 800), (.black, 900),
    ]
    return scale.min { abs($0.0.rawValue - w) < abs($1.0.rawValue - w) }!.1
  }

  /// A mouse event at a screen point of the board: down, move, up or cancel.
  private static func pointer(_ c: Command) throws {
    guard let wc = window, let w = wc.window else { throw Failure(description: "no board open") }
    if c.kind == "touch" { throw Failure(description: "the Mac has no touch") }
    let zoom = wc.scrollView.magnification
    let s = NSPoint(x: try c.need(c.x, "x"), y: try c.need(c.y, "y")), shown = wc.canvas.showing
    let at = wc.canvas.convert(NSPoint(x: shown.minX + s.x / zoom, y: shown.minY + s.y / zoom), to: nil)
    var mods: NSEvent.ModifierFlags = []
    if c.shift == true { mods.insert(.shift) }
    if c.option == true { mods.insert(.option) }
    let type: NSEvent.EventType
    switch try c.need(c.phase, "phase") {
    case "down":
      type = .leftMouseDown
      pressed = true
    case "move": type = pressed ? .leftMouseDragged : .mouseMoved
    case "up", "cancel":
      type = .leftMouseUp
      pressed = false
    case let phase: throw Failure(description: "unknown phase \(phase)")
    }
    let e = NSEvent.mouseEvent(
      with: type, location: at, modifierFlags: mods, timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: w.windowNumber, context: nil, eventNumber: 0, clickCount: c.clicks ?? 1, pressure: type == .mouseMoved ? 0 : 1)!
    w.sendEvent(e)
  }
}
#endif
