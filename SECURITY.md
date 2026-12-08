# Security

Atlas analysis is static and does not execute flow functions or read Node-RED credentials.

Palette and project describers are trusted JavaScript modules and do execute. Review them as project code.
Set `REDKERN_ATLAS_PROJECT_JS=false` to disable project JavaScript describers.
The runtime worker isolates CPU work; it is not a security sandbox and has the same filesystem/network privileges
as Node-RED. Do not install untrusted describers.

The admin status route requires `redkern.atlas.read` through Node-RED authentication and fails closed without
`adminAuth`. Output excludes URL credentials/query strings, SQL text and Function code.
