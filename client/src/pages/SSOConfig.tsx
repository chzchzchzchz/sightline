import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { ShieldCheck, Key, AlertTriangle, Copy } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";

/**
 * SSO / SAML configuration page.
 *
 * Organization admins configure their IdP (Okta, Microsoft Entra ID, OneLogin,
 * etc.) so their users can sign in with SSO instead of email/password.
 *
 * The certificate is the root of trust — a SAML response signed by any other
 * key is rejected, preventing a compromised IdP at one customer from
 * impersonating users at another.
 */
export default function SSOConfig() {
  const utils = trpc.useUtils();
  const { data: config, isLoading } = trpc.sso.config.useQuery();

  const [entityId, setEntityId] = useState("");
  const [ssoUrl, setSsoUrl] = useState("");
  const [certificate, setCertificate] = useState("");
  const [autoCreateUsers, setAutoCreateUsers] = useState(true);

  const configureSSO = trpc.sso.configure.useMutation({
    onSuccess: () => {
      utils.sso.config.invalidate();
      toast.success("SSO configured. Share the metadata URL with your IdP admin.");
    },
    onError: (e: { message?: string }) => toast.error(e.message || "Could not configure SSO"),
  });

  if (isLoading) return <div className="container max-w-3xl py-10" data-page-loading="true">Loading SSO configuration…</div>;
  if (!config) return <div className="container max-w-3xl py-10">No organization found.</div>;

  return (
    <div className="container max-w-3xl py-10 space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Single Sign-On (SAML)</h1>
        <p className="mt-1 text-sm text-ink-muted">
          Configure your IdP so your team can sign in with SSO. Users are
          automatically provisioned on first login (JIT).
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="h-4 w-4" />
            {config.configured ? "SSO Configured" : "Not Configured"}
          </CardTitle>
          <CardDescription>
            {config.configured
              ? "Your IdP is set up. Users can sign in through your identity provider."
              : "Set up SSO so your team can sign in through your IdP."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label>Configured</Label>
              <Badge variant={config.configured ? "default" : "secondary"}>
                {config.configured ? "Yes" : "No"}
              </Badge>
            </div>
            <div className="space-y-1">
              <Label>Entity ID</Label>
              <p className="font-mono text-xs text-ink-muted truncate">
                {config.entityId || "—"}
              </p>
            </div>
            <div className="space-y-1">
              <Label>SSO URL</Label>
              <p className="font-mono text-xs text-ink-muted truncate">
                {config.ssoUrl || "—"}
              </p>
            </div>
            <div className="space-y-1">
              <Label>Certificate</Label>
              <Badge variant={config.hasCertificate ? "default" : "secondary"}>
                {config.hasCertificate ? "Set" : "Not set"}
              </Badge>
            </div>
            <div className="space-y-1">
              <Label>Auto-create Users</Label>
              <Badge variant="secondary">{config.autoCreateUsers ? "On" : "Off"}</Badge>
            </div>
            <div className="space-y-1">
              <Label>Metadata URL</Label>
              <div className="flex items-center gap-2">
                <span className="flex-1 font-mono text-xs text-ink-muted truncate">
                  {config.metadataUrl}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => navigator.clipboard.writeText(config.metadataUrl)}
                  disabled={!config.metadataUrl}
                >
                  <Copy className="h-3 w-3" />
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label>ACS URL</Label>
              <div className="flex items-center gap-2">
                <span className="flex-1 font-mono text-xs text-ink-muted truncate">
                  {config.acsUrl}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => navigator.clipboard.writeText(config.acsUrl)}
                  disabled={!config.acsUrl}
                >
                  <Copy className="h-3 w-3" />
                </Button>
              </div>
            </div>
          </div>

          {config.configured && (
            <div className="pt-4 border-t">
              <Button
                onClick={() => {
                  const url = trpc.sso.loginUrl.useQuery(undefined, { enabled: true }).data?.url;
                  if (url) window.open(url, "_blank");
                }}
                disabled={!trpc.sso.loginUrl.useQuery(undefined, { enabled: true }).data}
              >
                <ShieldCheck className="h-4 w-4 mr-2" /> Test SSO Login
              </Button>
              <p className="text-xs text-ink-muted mt-2">
                Opens your IdP's login page in a new tab. After signing in, you'll be
                redirected back to this workspace.
              </p>
            </div>
          )}
        </CardContent>
      </Card>

      {!config.configured && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              <Key className="h-4 w-4" />
              Configure SSO
            </CardTitle>
            <CardDescription>
              Enter your IdP's details. The certificate is used to verify SAML
              responses — responses signed by any other key are rejected.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>IdP Entity ID (Issuer)</Label>
              <Input
                value={entityId}
                onChange={(e) => setEntityId(e.target.value)}
                placeholder="https://your-okta-domain.com/oauth2/default"
              />
              <p className="text-xs text-ink-muted">
                The issuer URI from your IdP's metadata.
              </p>
            </div>
            <div className="space-y-2">
              <Label>SSO URL (Single Sign-On Service)</Label>
              <Input
                value={ssoUrl}
                onChange={(e) => setSsoUrl(e.target.value)}
                placeholder="https://your-okta-domain.com/oauth2/default/v1/authorize"
              />
              <p className="text-xs text-ink-muted">
                Where your IdP posts the SAML response after the user signs in.
              </p>
            </div>
            <div className="space-y-2">
              <Label>X.509 Signing Certificate (PEM)</Label>
              <Textarea
                value={certificate}
                onChange={(e) => setCertificate(e.target.value)}
                placeholder="-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"
                className="font-mono text-xs"
                rows={4}
              />
              <p className="text-xs text-ink-muted">
                Your IdP's public certificate. Used to verify SAML response signatures.
              </p>
            </div>
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={autoCreateUsers}
                  onChange={(e) => setAutoCreateUsers(e.target.checked)}
                />
                Automatically create user accounts on first login (JIT provisioning)
              </Label>
              <p className="text-xs text-ink-muted">
                When on, users signing in via SSO are created automatically in this
                organization. When off, they must already have an account.
              </p>
            </div>
            <Button
              onClick={() =>
                configureSSO.mutate({ entityId, ssoUrl, certificate, autoCreateUsers })
              }
              disabled={!entityId || !ssoUrl || !certificate || configureSSO.isPending}
            >
              {configureSSO.isPending ? "Saving…" : (
                <>
                  <Key className="h-4 w-4 mr-2" /> Save SSO Configuration
                </>
              )}
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>How to Set Up Your IdP</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-2">
            <p className="text-sm text-ink-muted">1. In your IdP (Okta, Entra ID, etc.), create a new SAML app.</p>
            <p className="text-sm text-ink-muted">
              2. Set the Assertion Consumer Service (ACS) URL to:{""}
              <br />
              <code className="font-mono text-xs block ml-2 mt-1">{config.acsUrl}</code>
            </p>
            <p className="text-sm text-ink-muted">
              3. Set the Audience / Entity ID to:{""}
              <br />
              <code className="font-mono text-xs block ml-2 mt-1">
                {typeof window !== "undefined" ? window.location.origin : "http://localhost:3333"}/api/sso/metadata
              </code>
            </p>
            <p className="text-sm text-ink-muted">
              4. Download your IdP's signing certificate and paste it above.
            </p>
            <p className="text-sm text-ink-muted">
              5. Map the email attribute to `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress`.
            </p>
          </div>
          <div className="flex items-start gap-2 rounded-md border border-caution/40 bg-caution-subtle p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-caution" />
            <span>
              The IdP must sign its SAML responses. Unsigned responses are rejected.
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}