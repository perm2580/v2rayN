using System.Security.Cryptography.X509Certificates;
using v2rayN.WebAPI.Contracts;

namespace v2rayN.WebAPI.Api;

internal static class WebHttpsEndpoint
{
    private const string CertsDirEnv = "V2RAYN_WEB_CERTS_DIR";
    private const string CertFileEnv = "V2RAYN_WEB_CERT_FILE";
    private const string KeyFileEnv = "V2RAYN_WEB_KEY_FILE";
    private const string HttpsEnabledEnv = "V2RAYN_WEB_HTTPS_ENABLED";
    private const string HttpsPortEnv = "V2RAYN_WEB_HTTPS_PORT";

    public static void MapWebHttps(this WebApplication app)
    {
        app.MapGet("/api/https/config", GetHttpsConfig)
            .RequireAuthorization();

        app.MapPost("/api/https/config", SaveHttpsConfig)
            .RequireAuthorization();
    }

    private static IResult GetHttpsConfig()
    {
        var certFile = GetCertFilePath();
        var keyFile = GetKeyFilePath();
        var enabled = Environment.GetEnvironmentVariable(HttpsEnabledEnv)?.Equals("true", StringComparison.OrdinalIgnoreCase) ?? false;
        var hasCerts = File.Exists(certFile) && File.Exists(keyFile);

        string? subject = null;
        DateTimeOffset? expiry = null;
        if (hasCerts)
        {
            try
            {
                using var cert = new X509Certificate2(certFile);
                subject = cert.Subject;
                expiry = cert.NotAfter;
            }
            catch
            {
                // cert invalid or unreadable
            }
        }

        var port = Environment.GetEnvironmentVariable(HttpsPortEnv) ?? "9888";

        return Results.Ok(new
        {
            enabled,
            hasCertificates = hasCerts,
            certificateSubject = subject,
            certificateExpiry = expiry?.ToString("O"),
            port,
            restartRequired = false
        });
    }

    private static async Task<IResult> SaveHttpsConfig(HttpsConfigRequest request)
    {
        var certsDir = GetCertsDirectory();
        var certFile = GetCertFilePath();
        var keyFile = GetKeyFilePath();

        try
        {
            Directory.CreateDirectory(certsDir);
        }
        catch (IOException ex)
        {
            return Results.BadRequest(new { error = "cert_dir_create_failed", message = ex.Message });
        }

        // If enabling with certs provided, write them
        if (request.Enabled && !string.IsNullOrWhiteSpace(request.CertificatePem) && !string.IsNullOrWhiteSpace(request.PrivateKeyPem))
        {
            try
            {
                await File.WriteAllTextAsync(certFile, request.CertificatePem);
                await File.WriteAllTextAsync(keyFile, request.PrivateKeyPem);

                // Validate cert can be parsed
                using var cert = new X509Certificate2(certFile);
            }
            catch (IOException ex)
            {
                return Results.BadRequest(new { error = "cert_write_failed", message = ex.Message });
            }
            catch (Exception ex) when (ex is System.Security.Cryptography.CryptographicException or FormatException)
            {
                // Clean up bad files
                try { File.Delete(certFile); File.Delete(keyFile); } catch { }
                return Results.BadRequest(new { error = "cert_invalid", message = "Certificate or private key PEM is invalid." });
            }
        }

        // Update env file
        var envFile = Path.Combine(AppContext.BaseDirectory, ".env");
        try
        {
            var lines = File.Exists(envFile)
                ? new List<string>(await File.ReadAllLinesAsync(envFile))
                : new List<string>();

            var newLine = $"{HttpsEnabledEnv}={(request.Enabled ? "true" : "false")}";
            var updated = false;
            for (int i = 0; i < lines.Count; i++)
            {
                if (lines[i].StartsWith($"{HttpsEnabledEnv}=", StringComparison.Ordinal))
                {
                    lines[i] = newLine;
                    updated = true;
                    break;
                }
            }
            if (!updated)
                lines.Add(newLine);

            await File.WriteAllLinesAsync(envFile, lines);
        }
        catch (IOException ex)
        {
            return Results.BadRequest(new { error = "env_write_failed", message = ex.Message });
        }

        // Restart container to apply Kestrel HTTPS change
        // Docker restart policy will auto-restart us
        _ = Task.Run(() =>
        {
            Thread.Sleep(500);
            try
            {
                Environment.Exit(0);
            }
            catch { }
        });

        return Results.Ok(new
        {
            success = true,
            enabled = request.Enabled,
            message = request.Enabled
                ? "HTTPS certificate saved. Container restarting..."
                : "HTTPS disabled. Container restarting...",
            restartRequired = true
        });
    }

    private static string GetCertsDirectory() =>
        Environment.GetEnvironmentVariable(CertsDirEnv) ?? "/certs";

    private static string GetCertFilePath()
    {
        var overridePath = Environment.GetEnvironmentVariable(CertFileEnv);
        return !string.IsNullOrWhiteSpace(overridePath)
            ? overridePath
            : Path.Combine(GetCertsDirectory(), "cert.pem");
    }

    private static string GetKeyFilePath()
    {
        var overridePath = Environment.GetEnvironmentVariable(KeyFileEnv);
        return !string.IsNullOrWhiteSpace(overridePath)
            ? overridePath
            : Path.Combine(GetCertsDirectory(), "key.pem");
    }
}
