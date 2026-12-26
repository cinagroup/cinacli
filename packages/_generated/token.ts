import type {Policy} from '../contracts/types.js'
export const policies:Record<string,Policy> = {
  "token.admin.models.list": {
    "id": "token.admin.models.list",
    "command": "cina token admin models list",
    "stage": "M2",
    "implementation": "generated",
    "endpoint": "tokenAdmin",
    "source": "GET /api/admin/models",
    "credential": "token-admin",
    "effect": "read",
    "retry": "never",
    "exportByDefault": false,
    "permission": "models.read"
  },
  "token.catalog.get": {
    "id": "token.catalog.get",
    "command": "cina token catalog get",
    "stage": "M1",
    "implementation": "generated",
    "endpoint": "tokenProxy",
    "source": "GET /catalog/models/{vendor}/{slug}",
    "credential": "none",
    "effect": "read",
    "retry": "bounded-read",
    "exportByDefault": true
  },
  "token.catalog.list": {
    "id": "token.catalog.list",
    "command": "cina token catalog list",
    "stage": "M1",
    "implementation": "generated",
    "endpoint": "tokenProxy",
    "source": "GET /catalog/models",
    "credential": "none",
    "effect": "read",
    "retry": "bounded-read",
    "exportByDefault": true
  },
  "token.chat": {
    "id": "token.chat",
    "command": "cina token chat",
    "stage": "M4",
    "implementation": "manual",
    "endpoint": "tokenProxy",
    "source": [
      "GET /v1/models",
      "POST /v1/chat/completions"
    ],
    "credential": "token-user",
    "effect": "billable",
    "retry": "never",
    "exportByDefault": false,
    "featureGates": [
      "tokenInference"
    ],
    "confirmationRequired": true
  },
  "token.me": {
    "id": "token.me",
    "command": "cina token me",
    "stage": "M2",
    "implementation": "generated",
    "endpoint": "tokenProxy",
    "source": "GET /v1/me",
    "credential": "token-user",
    "effect": "read",
    "retry": "bounded-read",
    "exportByDefault": false
  },
  "token.models.list": {
    "id": "token.models.list",
    "command": "cina token models list",
    "stage": "M2",
    "implementation": "generated",
    "endpoint": "tokenProxy",
    "source": "GET /v1/models",
    "credential": "token-user",
    "effect": "read",
    "retry": "bounded-read",
    "exportByDefault": false
  },
  "token.providers.list": {
    "id": "token.providers.list",
    "command": "cina token providers list",
    "stage": "M1",
    "implementation": "generated",
    "endpoint": "tokenProxy",
    "source": "GET /catalog/providers",
    "credential": "none",
    "effect": "read",
    "retry": "bounded-read",
    "exportByDefault": true
  }
}
