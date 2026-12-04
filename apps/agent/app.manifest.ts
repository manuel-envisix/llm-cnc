export default {
  ...{
  "id": "envisix-agent",
  "displayName": "Envisix Agent",
  "aliases": [],
  "routing": {
    "domainSummary": "Envisix Agent workspace for chat threads and agent-assisted work",
    "canonicalIntents": [
      "open home",
      "start a chat",
      "open a chat thread"
    ],
    "entityNouns": [
      "chat thread"
    ],
    "negativeDisambiguators": []
  },
  "screens": {
    "defaultLandingScreen": "prepare",
    "definitions": {
      "prepare": {
        "show": {
          "route": "/prepare"
        }
      },
      "home": {
        "show": {
          "route": "/home"
        }
      },
      "chat": {
        "show": {
          "route": "/chat"
        }
      },
      "thread": {
        "show": {
          "route": "/chat/:threadId",
          "params": {
            "type": "object",
            "properties": {
              "threadId": {
                "type": "string",
                "minLength": 1
              }
            },
            "required": [
              "threadId"
            ]
          }
        }
      },
      "database": {
        "show": {
          "route": "/database"
        }
      },
      "extensions": {
        "show": {
          "route": "/extensions"
        }
      },
      "observability": {
        "show": {
          "route": "/observability"
        }
      },
      "agent": {
        "show": {
          "route": "/settings/agent"
        }
      },
      "settings": {
        "show": {
          "route": "/settings"
        }
      }
    }
  },
  "entities": {
    "thread": {
      "show": "thread"
    }
  },
  "suggestableCapabilities": [],
  "guide": "Open saved threads by ID. Leave the current view in place for background work."
},
  viewPolicy: { background: "keep", query: "reveal", create: "reveal", navigate: "open" } as const,
};
