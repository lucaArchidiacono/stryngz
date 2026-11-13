# Security

Report a vulnerability privately through [GitHub's advisory form](https://github.com/lucaArchidiacono/stryngz/security/advisories/new), not in a public issue.

## How this repository is checked

- **Dependabot alerts** flag dependencies with known vulnerabilities or malware. Dependabot security updates open pull requests with fixes where they can.
- **`bun audit`** fails the [Security workflow](.github/workflows/security.yml) when a dependency has a high or critical advisory. It runs on every push, on every pull request and every Monday. The release workflow runs it before publishing.
- **CodeQL** scans the code and the workflows. **Secret scanning** with push protection blocks committed API keys.

Alerts appear under the repository's **Security** tab.
