import type {Policy} from '../contracts/types.js'
export const policies:Record<string,Policy> = {
  "seek.files.list": {
    "id": "seek.files.list",
    "command": "cina seek files list",
    "stage": "M3",
    "implementation": "generated",
    "endpoint": "seek",
    "source": "MCP /mcp list_gadget_files",
    "credential": "seek-mcp",
    "effect": "private-read",
    "retry": "never",
    "exportByDefault": false,
    "featureGates": [
      "seekMcp"
    ],
    "serverFlags": [
      "MCP_ENABLED"
    ],
    "requiredScopes": [
      "catalog:read",
      "source:read"
    ]
  },
  "seek.files.read": {
    "id": "seek.files.read",
    "command": "cina seek files read",
    "stage": "M3",
    "implementation": "generated",
    "endpoint": "seek",
    "source": "MCP /mcp read_gadget_file",
    "credential": "seek-mcp",
    "effect": "private-read",
    "retry": "never",
    "exportByDefault": false,
    "featureGates": [
      "seekMcp"
    ],
    "serverFlags": [
      "MCP_ENABLED"
    ],
    "requiredScopes": [
      "catalog:read",
      "source:read"
    ]
  },
  "seek.login": {
    "id": "seek.login",
    "command": "cina seek login",
    "stage": "M3",
    "implementation": "manual",
    "endpoint": "seek",
    "source": [
      "GET /.well-known/oauth-authorization-server",
      "oauth:registration_endpoint",
      "oauth:authorization_endpoint",
      "oauth:token_endpoint"
    ],
    "credential": "none",
    "effect": "session",
    "retry": "never",
    "exportByDefault": false,
    "writesCredential": "seek-mcp",
    "featureGates": [
      "seekMcp"
    ],
    "serverFlags": [
      "MCP_ENABLED"
    ]
  },
  "seek.outputs.find": {
    "id": "seek.outputs.find",
    "command": "cina seek outputs find",
    "stage": "M3",
    "implementation": "generated",
    "endpoint": "seek",
    "source": "MCP /mcp find_outputs",
    "credential": "seek-mcp",
    "effect": "read",
    "retry": "never",
    "exportByDefault": false,
    "featureGates": [
      "seekMcp"
    ],
    "serverFlags": [
      "MCP_ENABLED"
    ],
    "requiredScopes": [
      "catalog:read"
    ]
  },
  "seek.proposals.create": {
    "id": "seek.proposals.create",
    "command": "cina seek proposals create",
    "stage": "M4",
    "implementation": "manual",
    "endpoint": "seek",
    "source": "MCP /mcp propose_gadget_change",
    "credential": "seek-mcp",
    "effect": "proposal",
    "retry": "never",
    "exportByDefault": false,
    "idempotency": "requestId",
    "featureGates": [
      "seekMcp",
      "seekProposals"
    ],
    "serverFlags": [
      "MCP_ENABLED",
      "MCP_PROPOSALS_ENABLED"
    ],
    "requiredScopes": [
      "catalog:read",
      "source:read",
      "draft:propose"
    ],
    "confirmationRequired": true
  },
  "seek.proposals.get": {
    "id": "seek.proposals.get",
    "command": "cina seek proposals get",
    "stage": "M4",
    "implementation": "generated",
    "endpoint": "seek",
    "source": "MCP /mcp get_proposal",
    "credential": "seek-mcp",
    "effect": "private-read",
    "retry": "never",
    "exportByDefault": false,
    "featureGates": [
      "seekMcp",
      "seekProposals"
    ],
    "serverFlags": [
      "MCP_ENABLED",
      "MCP_PROPOSALS_ENABLED"
    ],
    "requiredScopes": [
      "catalog:read",
      "source:read",
      "draft:propose"
    ]
  },
  "seek.status": {
    "id": "seek.status",
    "command": "cina seek status",
    "stage": "M1",
    "implementation": "manual",
    "endpoint": "seek",
    "source": [
      "GET /api/session",
      "GET /.well-known/oauth-protected-resource/mcp"
    ],
    "credential": "none",
    "effect": "probe",
    "retry": "never",
    "exportByDefault": false
  },
  "seek.workspaces.list": {
    "id": "seek.workspaces.list",
    "command": "cina seek workspaces list",
    "stage": "M3",
    "implementation": "generated",
    "endpoint": "seek",
    "source": "MCP /mcp list_workspaces",
    "credential": "seek-mcp",
    "effect": "read",
    "retry": "never",
    "exportByDefault": false,
    "featureGates": [
      "seekMcp"
    ],
    "serverFlags": [
      "MCP_ENABLED"
    ],
    "requiredScopes": [
      "catalog:read"
    ]
  }
}
