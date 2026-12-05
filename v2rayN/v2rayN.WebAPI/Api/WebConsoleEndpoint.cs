using System.Reflection;

namespace v2rayN.WebAPI.Api;

/// <summary>
/// Serves the built-in management console (single-page, same-origin assets only).
/// The WebAPI upstream ships API-only; this adds a minimal UI at "/".
/// </summary>
internal static class WebConsoleEndpoint
{
    private const string HtmlResourceName = "v2rayN.WebAPI.Assets.console.html";
    private const string JsResourceName = "v2rayN.WebAPI.Assets.console.js";

    private static readonly Lazy<string> Html = new(() => ReadResource(HtmlResourceName));
    private static readonly Lazy<string> Js = new(() => ReadResource(JsResourceName));

    public static void MapWebConsole(this WebApplication app)
    {
        app.MapGet("/", (HttpContext context) => Asset(context, Html.Value, "text/html; charset=utf-8"));
        app.MapGet("/index.html", (HttpContext context) => Asset(context, Html.Value, "text/html; charset=utf-8"));
        app.MapGet("/console.js", (HttpContext context) => Asset(context, Js.Value, "text/javascript; charset=utf-8"));
        app.MapGet("/favicon.ico", () => Results.NoContent());

        // Build/attribution info for the "About" panel (session-protected like other /api routes).
        app.MapGet("/api/about", () => Results.Ok(new
        {
            sourceVersion = Environment.GetEnvironmentVariable("V2RAYN_SOURCE_VERSION") ?? "unknown",
            buildVersion = Environment.GetEnvironmentVariable("V2RAYN_BUILD_VERSION") ?? "unknown",
            repository = "2dust/v2rayN",
            license = "GPL-3.0",
        }));
    }

    private static IResult Asset(HttpContext context, string content, string contentType)
    {
        // Never let browsers or reverse proxies serve a stale console after an image update.
        context.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate";
        context.Response.Headers.Pragma = "no-cache";
        return Results.Content(content, contentType);
    }

    private static string ReadResource(string name)
    {
        var assembly = typeof(WebConsoleEndpoint).Assembly;
        using var stream = assembly.GetManifestResourceStream(name)
            ?? throw new InvalidOperationException($"Missing embedded resource '{name}'.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
