using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using v2rayN.WebAPI.Contracts;

namespace v2rayN.WebAPI.Api;

internal static class WebHttpsEndpoint
{
    private const string CertsDirEnv = "V2RAYN_WEB_CERTS_DIR";
    private const string CertFileEnv = "V2RAYN_WEB_CERT_FILE";
    private const string KeyFileEnv = "V2RAYN_WEB_KEY_FILE";
    private const string HttpsEnabledEnv = "V2RAYN_WEB_HTTPS_ENABLED";
    private const string HttpsFlagFileEnv = "V2RAYN_WEB_HTTPS_FLAG_FILE";
    private const string HttpsPortEnv = "V2RAYN_WEB_HTTPS_PORT";

    public static void MapWebHttps(this WebApplication app)
    {
        app.MapGet("/api/https/config", GetHttpsConfig);
        app.MapPost("/api/https/config", SaveHttpsConfig);
    }

    private static IResult GetHttpsConfig()
    {
        var certFile = GetCertFilePath();
        var keyFile = GetKeyFilePath();
        var enabled = ReadEnabledFlag();
        var hasCerts = File.Exists(certFile) && File.Exists(keyFile);

        string? subject = null;
        DateTimeOffset? expiry = null;
        if (hasCerts)
        {
            try
            {
                using var cert = X509CertificateLoader.LoadCertificateFromFile(certFile);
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

        // Validate the certificate/key pair before touching any file on disk.
        if (request.Enabled && !string.IsNullOrWhiteSpace(request.CertificatePem) && !string.IsNullOrWhiteSpace(request.PrivateKeyPem))
        {
            try
            {
                using var validated = X509Certificate2.CreateFromPem(request.CertificatePem, request.PrivateKeyPem);
            }
            catch (Exception ex) when (ex is CryptographicException or ArgumentException or FormatException)
            {
                return Results.BadRequest(new { error = "cert_invalid", message = "Certificate or private key PEM is invalid or does not match." });
            }

            try
            {
                await File.WriteAllTextAsync(certFile, request.CertificatePem);
                await File.WriteAllTextAsync(keyFile, request.PrivateKeyPem);
            }
            catch (IOException ex)
            {
                try { File.Delete(certFile); File.Delete(keyFile); } catch { }
                return Results.BadRequest(new { error = "cert_write_failed", message = ex.Message });
            }
        }

        // Persist the enable flag outside the container layer so it survives recreation.
        try
        {
            var flagFile = GetFlagFilePath();
            Directory.CreateDirectory(Path.GetDirectoryName(flagFile)!);
            await File.WriteAllTextAsync(flagFile, request.Enabled ? "true" : "false");
        }
        catch (IOException ex)
        {
            return Results.BadRequest(new { error = "flag_write_failed", message = ex.Message });
        }

        // Kestrel endpoints can only change on startup; the container restart policy brings us back.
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
                ? "HTTPS configuration saved. Container restarting to apply."
                : "HTTPS disabled. Container restarting to apply.",
            restartRequired = true
        });
    }

    private static bool ReadEnabledFlag()
    {
        try
        {
            var flagFile = GetFlagFilePath();
            if (File.Exists(flagFile))
            {
                var value = File.ReadAllText(flagFile).Trim();
                if (value.Equals("true", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
                if (value.Equals("false", StringComparison.OrdinalIgnoreCase))
                {
                    return false;
                }
            }
        }
        catch (IOException)
        {
            // fall through to environment default
        }
        catch (UnauthorizedAccessException)
        {
            // fall through to environment default
        }

        return Environment.GetEnvironmentVariable(HttpsEnabledEnv)?.Equals("true", StringComparison.OrdinalIgnoreCase) ?? false;
    }

    private static string GetCertsDirectory() =>
        Environment.GetEnvironmentVariable(CertsDirEnv) ?? "/certs";

    private static string GetFlagFilePath() =>
        Environment.GetEnvironmentVariable(HttpsFlagFileEnv) ?? "/data/https.enabled";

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
