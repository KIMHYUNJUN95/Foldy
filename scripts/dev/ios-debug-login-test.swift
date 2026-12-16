import Foundation

@main
struct DebugLoginTest {
    static func main() {
        let origin = "https://stay-ops-two.vercel.app"
        let root = URLRequest(url: URL(string: origin)!)
        let callback = URLRequest(url: URL(string: origin + "/auth/callback?code=test")!)

        for path in ["", "/"] {
            var launch = DebugLoginLaunch()
            var first = URLRequest(url: URL(string: origin + path)!)
            first.setValue("test", forHTTPHeaderField: "X-Test")
            let start = launch.prepare(first)
            precondition(start.url?.absoluteString == origin + "/auth/login?next=%2Fmobile")
            precondition(start.value(forHTTPHeaderField: "X-Test") == "test")
            precondition(launch.prepare(callback) == callback)
            precondition(launch.prepare(root) == root)
        }

        var post = root
        post.httpMethod = "POST"
        post.httpBody = Data("test".utf8)
        let other = ["http://localhost:3216", "https://preview.example.com", origin + "/mobile",
                     origin + "/?next=/admin", origin + "/#section"].map { URLRequest(url: URL(string: $0)!) }
        for request in other + [post, callback] {
            var launch = DebugLoginLaunch()
            let result = launch.prepare(request)
            precondition(result == request && result.httpBody == request.httpBody)
            precondition(launch.prepare(root) == root)
        }
        print("Debug login checks passed")
    }
}
