import Foundation

/// The shared web reader owns validation and migration. Store its complete
/// cookie string, including attributes, without relying on WebKit site data.
struct PreferencesStore {
    let defaults: UserDefaults
    let key: String

    var value: String? {
        get { defaults.string(forKey: key) }
        nonmutating set { defaults.set(newValue, forKey: key) }
    }
}
