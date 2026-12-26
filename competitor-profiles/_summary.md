# Competitor Summary — Codebase & Doc Audit Tools

**Generated:** 2026-12-27
**Note:** Observed facts come from public web sources retrieved on 2026-12-27.

| Tool | Observed Pricing | Observed Focus | Inferred Gap / Implication for BloodScan |
|---|---|---|---|
| **CodeScene** | Free OSS; Standard ~€18/active author/mo; Pro ~€27/active author/mo (annual) | Behavioral code health, commit churn hotspots, team dynamics | **Inferred:** Aimed at multi-dev engineering orgs on annual contracts; overkill for a 1-time handover audit or solo freelancer. |
| **SonarCloud** | Free up to 50k LOC; Team from $34/mo (LOC tiers) | Deep static security/bug analysis across 45+ languages in CI | **Inferred:** Heavy setup and rule noise; does not check relative Markdown doc links or package a client-facing handover summary. |
| **Stepsize AI** | Entry team tiers around $29/mo | Tech debt linked to Jira / Linear sprint backlogs | **Inferred:** Requires issue-tracker integration; not built for standalone repo snapshots or public URL checks. |
| **SystemAudit.dev / CodeDD** | Self-serve ~$49–$199/report; M&A enterprise custom | Security & technical due-diligence audits | **Implication:** Confirms buyers pay $49–$199 per codebase audit report, validating BloodScan's $49 entry price point. |
| **markdown-link-check / lychee** | Free open-source CLI / GitHub Action | Link checking only | **Implication:** Competing on link-checking alone has zero pricing power; value comes from bundling doc health + debt inventory + bloated-file risks into an executive report. |

## Positioning Wedge
Target **freelancers, agencies, and pre-release maintainers** who want an instant, zero-OAuth **Repo Handover & Pre-Release Audit** (docs + debt + file risks) in seconds for **$49**, without installing a heavy CI platform.
