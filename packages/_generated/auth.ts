import type {Policy} from '../contracts/types.js'
export const policies:Record<string,Policy> = {
  "auth.capabilities": {
    "id": "auth.capabilities",
    "command": "cina auth capabilities",
    "stage": "M1",
    "implementation": "generated",
    "endpoint": "auth",
    "source": "GET /api/auth/capabilities",
    "credential": "none",
    "effect": "read",
    "retry": "bounded-read",
    "exportByDefault": true
  },
  "auth.discover": {
    "id": "auth.discover",
    "command": "cina auth discover",
    "stage": "M1",
    "implementation": "generated",
    "endpoint": "auth",
    "source": "GET /.well-known/openid-configuration",
    "credential": "none",
    "effect": "read",
    "retry": "bounded-read",
    "exportByDefault": true
  },
  "auth.login": {
    "id": "auth.login",
    "command": "cina auth login",
    "stage": "M2",
    "implementation": "manual",
    "endpoint": "auth",
    "source": [
      "GET /.well-known/openid-configuration",
      "oidc:authorization_endpoint",
      "oidc:token_endpoint",
      "oidc:jwks_uri",
      "oidc:userinfo_endpoint"
    ],
    "credential": "none",
    "effect": "session",
    "retry": "never",
    "exportByDefault": false,
    "writesCredential": "auth-oidc"
  },
  "auth.logout": {
    "id": "auth.logout",
    "command": "cina auth logout",
    "stage": "M2",
    "implementation": "manual",
    "endpoint": "auth",
    "source": [
      "oidc:revocation_endpoint (optional)",
      "local:forget"
    ],
    "credential": "auth-oidc",
    "effect": "session",
    "retry": "never",
    "exportByDefault": false
  },
  "auth.whoami": {
    "id": "auth.whoami",
    "command": "cina auth whoami",
    "stage": "M2",
    "implementation": "manual",
    "endpoint": "auth",
    "source": "oidc:userinfo_endpoint",
    "credential": "auth-oidc",
    "effect": "read",
    "retry": "never",
    "exportByDefault": false,
    "requiredScopes": [
      "openid"
    ]
  }
}
