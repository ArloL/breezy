import Foundation

/// The installed app's bundle id, which only Release builds have (project.yml).
public let installedBundleID = "local.breezy.app"

/// Where a launch keeps its boards.
public enum StorePlace: Equatable, Sendable {
  /// The installed app's folder, with the owner's boards and shared spaces.
  case installed
  /// A temporary folder of its own, which knows no space and so no server.
  case fresh
  case given(String)
}

/// Where the app with this bundle id, given these launch arguments, keeps its boards: a copy under another id never opens
/// the installed app's by default.
public func storePlace(bundleID: String?, _ argument: (String) -> String?) -> StorePlace {
  if let dir = argument("BreezyStore") { return .given(dir) }
  let scripted = argument("BreezyBoard") != nil || argument("BreezyControl") != nil
  return scripted || bundleID != installedBundleID ? .fresh : .installed
}
