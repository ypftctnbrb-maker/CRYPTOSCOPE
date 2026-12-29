# Public beta security hotfix — 2026-12-29

Scope: security only. Published Site v76 from source 901a895a1ee23407f003925241e9bd78cc0e6060 (deployment appgdep_6b337ee141088191b8b3a9ec67e05b46 succeeded), based on v75 source ae3762f361d5ac0d89bbbdc72adf3396d24e7e8b. All 950 packaged frontend assets and data configuration remained byte-identical. GitHub candidate retains ongoing stage 4 coin metadata changes separately.

Read-only baseline: public HTTPS and HTTP-to-HTTPS redirect worked; response header CSP only constrained connect-src (HTML had a stricter meta CSP); HSTS, referrer policy and permissions policy absent. Release asset pattern scan found no confirmed credentials; 9 apparent sk- matches were CoinGecko asset IDs, not credentials. This is not a full history secret scan or penetration test.

Worker: full browser CSP for isolated profiles, explicit frame ancestors (self and ChatGPT), nosniff, referrer and permissions policy, one-day HSTS on HTTPS, JSON clickjacking protection. Bounded per-isolate per-IP request budget for public relay routes, with Retry-After, no persistent IP storage or IP logging; preserves existing upstream allowlists and budgets. This is not a distributed edge WAF or DDoS guarantee; no load test performed. Browser direct third-party API calls are not covered. No DNS, mail, paid feature, or account-level control changes.

Checks: 45 focused Node tests passed (worker, profiles, catalogue, public information). Exact generated v76 worker fixture verified HTML, CSP/HSTS, public assets, disabled market relay, per-IP budget and unrelated client. Live HEAD https://cryptoscope.app/ returned HTTP/2 200 and new headers. HTML comparison differs only in edge-generated transient challenge script; asset payload identical. No physical Safari or sustained load validation; GitHub/Cloudflare 2FA and deployment-level WAF/monitoring remain to be verified, as does site remix policy.

Next security release: confirm physical mobile, check provider-level limits and logs; no broad access change without owner approval. Preserve this Worker hardening in future release generation.
