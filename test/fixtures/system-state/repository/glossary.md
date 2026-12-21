# Glossary

## Workflow terms

- **Tool**: A workflow a user invokes as `/effective-flow <tool>`. Avoid: command, skill.
- **Leaf executor**: A worker that starts no sub-agent and ends with `DONE` or `ABORT`. Avoid: sub-orchestrator.
- **Spawn site**: The marked place in a tool source where one worker starts. Avoid: none.

## Delivery terms

- **Source branch**: The `develop` branch where all source work happens. Avoid: main branch.
- **Delivery branch**: The release-written `main` branch that carries only the portable build. Avoid: source branch.
