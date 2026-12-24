import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    // A scene can be discarded while audio is playing in the background.
    // The next scene reconnects to this same sitting until the app exits.
    let bridge = SessionBridge()
}

/// The scene owns the window and its single web host for the life of the UI.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var host: WebViewHost? { window?.rootViewController as? WebViewHost }

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene,
              let app = UIApplication.shared.delegate as? AppDelegate else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = WebViewHost(bridge: app.bridge)
        self.window = window
        window.makeKeyAndVisible()
        self.scene(scene, openURLContexts: connectionOptions.urlContexts)
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        for context in contexts { host?.open(context.url) }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        host?.bridge.setActive(true)
    }

    func sceneWillResignActive(_ scene: UIScene) {
        host?.bridge.setActive(false)
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        host?.bridge.setBackgrounded(true)
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        host?.bridge.setBackgrounded(false)
    }
}
