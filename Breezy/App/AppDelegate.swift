import AppKit
import BreezyKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
  func applicationWillFinishLaunching(_ notification: Notification) {
    NSApp.mainMenu = MainMenu.make()
    // the boards open at quit come back on relaunch, whatever "Close windows when quitting an
    // application" says in System Settings; this app's own setting overrides that global one
    UserDefaults.standard.set(true, forKey: "NSQuitAlwaysKeepsWindows")
    let dir = DebugLaunch.storeDirectory
    do {
      Library.shared = try Library(directory: dir)
    } catch {
      let alert = NSAlert()
      alert.messageText = "Breezy can’t read its boards"
      alert.informativeText = "\(error.localizedDescription)\n\nThe files are left as they are: \(dir.appendingPathComponent("Spaces").path)"
      alert.runModal()
      exit(1)
    }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    DebugLaunch.start()
    if !DebugLaunch.active && Library.shared.documents.isEmpty { Library.shared.showWindow() }
    let unreadable = Library.shared.spaces.unreadable
    if !DebugLaunch.active && !unreadable.isEmpty {
      let alert = NSAlert()
      alert.messageText = "Breezy can’t read some of its boards"
      alert.informativeText = "The rest open as usual. The files are kept as they were:\n\n" + unreadable.map(\.path).joined(separator: "\n")
      alert.runModal()
    }
    Library.shared.syncNow()
  }

  func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool { false }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    if !flag { Library.shared.showWindow() }
    // a window in the Dock counts as visible: AppKit brings it back
    return flag
  }

  func applicationWillTerminate(_ notification: Notification) { Library.shared.quit() }

  @objc func newBoard(_ sender: Any?) {
    MainActor.assumeIsolated { Library.shared.newBoard(in: Library.shared.currentGroup) }
  }

  /// ⇧⌘B with no board window in front, which would take it (`BoardWindowController.toggleBoards`).
  @objc func toggleBoards(_ sender: Any?) { MainActor.assumeIsolated { Library.shared.showWindow().listShown = true } }

  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    switch item.action {
    case #selector(shareInvite(_:)), #selector(renameSpace(_:)), #selector(leaveSpace(_:)):
      return MainActor.assumeIsolated { group(item).space != nil }
    case #selector(toggleBoards(_:)):
      item.title = "Show Boards"
      return true
    default: return true
    }
  }

  @MainActor private func field(_ placeholder: String) -> NSTextField {
    let f = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
    f.placeholderString = placeholder
    return f
  }

  /// Fields, each under its label.
  @MainActor private func form(_ fields: [(String, NSTextField)]) -> NSView {
    let stack = NSStackView(views: fields.flatMap { label, f in
      f.widthAnchor.constraint(equalToConstant: 320).isActive = true
      f.setAccessibilityLabel(label)
      return [NSTextField(labelWithString: label), f]
    })
    stack.orientation = .vertical
    stack.alignment = .leading
    stack.spacing = 4
    stack.frame = NSRect(origin: .zero, size: stack.fittingSize)
    return stack
  }

  /// Runs `alert` until `wrong` finds nothing to say of what was typed, or it is cancelled. It is the same alert again,
  /// so what was typed stays.
  @MainActor private func ask(_ alert: NSAlert, wrong: () -> String?) -> Bool {
    while alert.runModal() == .alertFirstButtonReturn {
      guard let problem = wrong() else { return true }
      alert.informativeText = problem
      alert.layout()
    }
    return false
  }

  @MainActor private func tell(_ message: String, _ info: String) {
    let alert = NSAlert()
    alert.messageText = message
    alert.informativeText = info
    alert.runModal()
  }

  @MainActor private func confirm(_ message: String, _ info: String, _ button: String) -> Bool {
    let alert = NSAlert()
    alert.messageText = message
    alert.informativeText = info
    alert.addButton(withTitle: button)
    alert.addButton(withTitle: "Cancel")
    return alert.runModal() == .alertFirstButtonReturn
  }

  /// The group a space menu item was made for, else the current one.
  @MainActor private func group(_ sender: Any?) -> Spaces.Group {
    (sender as? NSMenuItem)?.representedObject as? Spaces.Group ?? Library.shared.currentGroup
  }

  @MainActor private func show(_ group: Spaces.Group) {
    let wc = Library.shared.showWindow()
    wc.listShown = true
    wc.list.reload()
    wc.list.select(group)
  }

  @MainActor @objc func newSpace(_ sender: Any?) {
    let name = field(""), server = field("https://example.com/breezy/sync.php")
    server.stringValue = UserDefaults.standard.string(forKey: "BreezyLastServer") ?? ""
    let alert = NSAlert()
    alert.messageText = "New Space"
    alert.informativeText = "A name for the space and the address of your Breezy server. Boards are encrypted on this Mac; the server can’t read them."
    alert.accessoryView = form([("Name", name), ("Server", server)])
    let create = alert.addButton(withTitle: "Create")
    alert.addButton(withTitle: "Cancel")
    alert.window.initialFirstResponder = name
    func trimmed(_ f: NSTextField) -> String { f.stringValue.trimmingCharacters(in: .whitespacesAndNewlines) }
    create.isEnabled = false
    let typed = NotificationCenter.default.addObserver(forName: NSControl.textDidChangeNotification, object: name, queue: nil) { _ in
      MainActor.assumeIsolated { create.isEnabled = !trimmed(name).isEmpty }
    }
    defer { NotificationCenter.default.removeObserver(typed) }
    guard ask(alert, wrong: {
      let url = trimmed(server)
      if Invite.validServer(url) { return nil }
      alert.window.initialFirstResponder = server
      return url.isEmpty ? "Type your server’s address." : "That isn’t a server address. Use an https:// address ending in sync.php."
    }) else { return }
    let title = trimmed(name), url = trimmed(server)
    UserDefaults.standard.set(url, forKey: "BreezyLastServer")
    let g = Library.shared.spaces.newSpace(server: url, name: title)
    Library.shared.syncNow()
    show(g)
  }

  @MainActor @objc func joinSpace(_ sender: Any?) {
    let input = field("")
    let alert = NSAlert()
    alert.messageText = "Join Space"
    alert.informativeText = "Paste the invite link."
    alert.accessoryView = form([("Invite link", input)])
    alert.addButton(withTitle: "Join")
    alert.addButton(withTitle: "Cancel")
    alert.window.initialFirstResponder = input
    var invite: Invite?
    guard ask(alert, wrong: {
      invite = Invite(link: input.stringValue)
      return invite == nil ? "That isn’t an invite link. Copy the whole link and paste it." : nil
    }), let invite else { return }
    join(invite)
  }

  /// Joins as Join Space does: the list shows the space, which keeps its relay connected and polls it.
  @MainActor func join(_ invite: Invite) {
    let g = Library.shared.spaces.join(invite)
    Library.shared.syncNow()
    show(g)
  }

  @MainActor @objc func yourName(_ sender: Any?) {
    let input = field("Name")
    input.stringValue = Library.shared.spaces.me.name
    let alert = NSAlert()
    alert.messageText = "Your Name"
    alert.informativeText = "Others in your spaces see it beside your cursor."
    alert.accessoryView = input
    alert.addButton(withTitle: "OK")
    alert.addButton(withTitle: "Cancel")
    alert.window.initialFirstResponder = input
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    let name = input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    if !name.isEmpty { Library.shared.setName(name) }
  }

  @MainActor @objc func renameSpace(_ sender: Any?) {
    let g = group(sender)
    guard g.space != nil else { return }
    let input = field("Name")
    input.stringValue = g.name
    let alert = NSAlert()
    alert.messageText = "Rename Space"
    alert.informativeText = "The new name shows on every device in the space."
    alert.accessoryView = input
    alert.addButton(withTitle: "Rename")
    alert.addButton(withTitle: "Cancel")
    alert.window.initialFirstResponder = input
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    let name = input.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
    if !name.isEmpty && name != g.name { Library.shared.rename(g, name) }
  }

  @MainActor @objc func shareInvite(_ sender: Any?) {
    guard let link = group(sender).store.invite?.link else { return }
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(link, forType: .string)
    // clipboard managers leave out what is marked concealed
    NSPasteboard.general.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
    tell("Invite link copied", "Paste it into Join Space on the other device. Anyone with the link can read and change every board in this space.")
  }

  @MainActor @objc func leaveSpace(_ sender: Any?) {
    let g = group(sender)
    let n = g.store.pending.count
    let lost = n == 0 ? "" : ", but \(n == 1 ? "1 change that hasn’t" : "\(n) changes that haven’t") reached the server yet \(n == 1 ? "is" : "are") lost"
    guard g.space != nil,
          confirm("Leave “\(g.name)”?", "Its boards are removed from this device. Others in the space keep them\(lost).", "Leave")
    else { return }
    Library.shared.leave(g)
  }

  @MainActor @objc func moveBoard(_ sender: NSMenuItem) {
    guard let m = sender.representedObject as? Move, let source = Library.shared.spaces.group(of: m.board),
          let title = source.store.title(of: m.board) else { return }
    if source.space != nil {
      guard confirm("Move “\(title)” to “\(m.group.name)”?", "It is removed from “\(source.name)” on every device.", "Move") else { return }
    }
    Library.shared.move(m.board, to: m.group)
  }
}

/// A board and the group a menu item moves it to.
final class Move: NSObject {
  let board: String
  let group: Spaces.Group

  init(board: String, group: Spaces.Group) {
    self.board = board
    self.group = group
  }

  /// The groups board `id` can go to; nil with none, so that the item it hangs from is off.
  @MainActor static func menu(for id: String?) -> NSMenu? {
    guard let id, let own = Library.shared.spaces.group(of: id) else { return nil }
    let menu = NSMenu()
    for g in Library.shared.spaces.groups where g !== own {
      let i = NSMenuItem(title: g.name, action: #selector(AppDelegate.moveBoard(_:)), keyEquivalent: "")
      i.representedObject = Move(board: id, group: g)
      menu.addItem(i)
    }
    return menu.items.isEmpty ? nil : menu
  }
}

/// Puts where the front window's board can go under File's Move Board to, each time the menu opens.
final class MoveMenu: NSObject, NSMenuDelegate {
  static let shared = MoveMenu()
  static let title = "Move Board to"

  func menuNeedsUpdate(_ menu: NSMenu) {
    MainActor.assumeIsolated {
      let item = menu.item(withTitle: Self.title), to = Move.menu(for: Library.shared.front?.boardID)
      item?.submenu = to
      // AppKit switches it off while it has no submenu, and not on again once it has one
      item?.isEnabled = to != nil
    }
  }
}
