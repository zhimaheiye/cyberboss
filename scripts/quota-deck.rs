// Build as a local example in the companion Deck checkout. No Tauri UI or scheduler.
include!("../src/lib.rs");

fn main() {
    let source = std::env::args().nth(1).unwrap_or_default();
    let cards = tauri::async_runtime::block_on(async {
        match source.as_str() {
            "antigravity" => antigravity_oauth::accounts().await.unwrap_or_else(|_| std::process::exit(2)),
            "gemini" => provider_registry::fetch_accounts("gemini").await,
            "custom" => {
                let mut cards = Vec::new();
                for provider in provider_registry::snapshot().providers.into_iter().filter(|p| p.custom) {
                    for mut card in custom::fetch_accounts(&provider.id) {
                        card.account.id = format!("{}:{}", provider.id, card.account.id);
                        card.account.label = Some(match card.account.label {
                            Some(label) => format!("{} · {}", provider.name, label),
                            None => provider.name.clone(),
                        });
                        cards.push(card);
                    }
                }
                cards
            }
            _ => std::process::exit(1),
        }
    });
    let rows: Vec<_> = cards.into_iter().map(|card| {
        use sha2::{Digest, Sha256};
        let mut row = serde_json::json!({
            "id": format!("{:x}", Sha256::digest(card.account.id.as_bytes())),
            "label": card.account.label, "enabled": card.account.enabled
        });
        if let ProviderQuota::Ok { plan, windows, fetched_at, stale, .. } = card.quota {
            row["plan"] = serde_json::json!(plan);
            row["observed"] = serde_json::json!(stale.as_ref().and_then(|s| s.observed_at).unwrap_or(fetched_at));
            row["cached"] = serde_json::json!(stale.is_some());
            row["windows"] = serde_json::json!(windows);
        }
        row
    }).collect();
    println!("{}", serde_json::Value::Array(rows));
}
