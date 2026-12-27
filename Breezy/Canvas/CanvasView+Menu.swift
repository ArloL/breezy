import AppKit
import BreezyKit

/// The context menus of a card, a lane and the board. One on a card or lane that isn't selected is about it alone and
/// leaves the selection, as in the list of boards.
extension CanvasView: NSMenuDelegate {
  override func menu(for event: NSEvent) -> NSMenu? {
    guard drag == nil else { return nil }
    // what is seen there, before the end of an edit moves it
    let p = world(event), seen = core.hit(at: Point(p)).card ?? shown.lanes.last { $0.rect.contains(p.x, p.y) }?.id
    endEditing()
    if window?.firstResponder !== self { window?.makeFirstResponder(self) }
    let menu = AboutMenu()
    menu.autoenablesItems = false
    menu.delegate = self
    guard let id = seen else {
      menu.items = [
        ContextItem("New Card") { [weak self] in self?.newCard(at: p) },
        ContextItem("New Lane") { [weak self] in
          self?.window?.makeKeyAndOrderFront(nil)
          self?.addLane(at: p, pointed: true)
        },
        .separator(),
        ContextItem("Paste", on: canPaste) { [weak self] in
          self?.core.clicked(at: Point(p))
          self?.paste(near: p)
        },
      ]
      return menu
    }
    let ids = core.meant(by: id), free = ids.subtracting(core.taken())
    menu.ids = ids
    let delete = ContextItem("Delete", on: !free.isEmpty) { [weak self] in self?.core.delete(ids) }
    if board.card(id) != nil {
      let alone = free == [id], cards = ids.filter { board.card($0) != nil }, colours = colours(of: free)
      let colour = NSMenuItem(title: "Colour", action: nil, keyEquivalent: "")
      let five = NSMenu()
      five.autoenablesItems = false
      five.items = MainMenu.colours.enumerated().map { i, name in
        let item = ContextItem(name) { [weak self] in self?.core.setColor(i + 1, of: ids) }
        item.state = mark(i + 1, among: colours)
        return item
      }
      colour.submenu = five
      colour.isEnabled = !colours.isEmpty
      menu.items = [
        ContextItem("Edit", on: alone) { [weak self] in self?.write(in: id) },
        ContextItem("Turn Over", on: alone) { [weak self] in
          guard let self else { return }
          turn(turned == id ? nil : id)
        },
        colour,
        .separator(),
        ContextItem("Copy") { [weak self] in
          guard let self, let boardID else { return }
          write(core.copy(cards, board: boardID))
        },
        delete,
      ]
    } else if board.lane(id) != nil {
      menu.items = [
        ContextItem("New Card") { [weak self] in self?.newCard(at: p) },
        .separator(),
        ContextItem("Rename", on: free == [id]) { [weak self] in self?.write(in: id) },
        delete,
      ]
    } else {
      // what someone else is only just making
      return nil
    }
    return menu
  }

  func menuWillOpen(_ menu: NSMenu) { pointed = (menu as? AboutMenu)?.ids }

  func menuDidClose(_ menu: NSMenu) { pointed = nil }

  /// The menu can be another window's than the key one.
  private func write(in id: String) {
    window?.makeKeyAndOrderFront(nil)
    selection = [id]
    if turned != nil, turned != id { turn(nil) }
    write()
  }

  private func newCard(at p: NSPoint) {
    window?.makeKeyAndOrderFront(nil)
    model.act(core.view)
    guard !model.inGesture else { return }
    if turned != nil { turn(nil) }
    addCard(at: p)
  }

  /// The colours cards `ids` have.
  func colours(of ids: Set<String>) -> Set<Int> { Set(ids.compactMap { board.card($0)?.color }) }

  /// How a menu marks `colour` for cards that have `colours`.
  func mark(_ colour: Int, among colours: Set<Int>) -> NSControl.StateValue {
    !colours.contains(colour) ? .off : colours.count == 1 ? .on : .mixed
  }
}

/// A context menu and the cards and lanes it is about.
private final class AboutMenu: NSMenu {
  var ids: Set<String> = []
}

/// A menu item that does `act`.
private final class ContextItem: NSMenuItem {
  private let act: () -> Void

  init(_ title: String, on: Bool = true, _ act: @escaping () -> Void) {
    self.act = act
    super.init(title: title, action: #selector(run), keyEquivalent: "")
    target = self
    isEnabled = on
  }

  required init(coder: NSCoder) { fatalError() }

  @objc private func run() { act() }
}
