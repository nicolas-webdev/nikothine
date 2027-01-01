//! Native UI has to use the same choice as the webview. Menu IDs, commands and
//! destinations never come from translated text.
use std::sync::RwLock;

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    En,
    Ja,
}

static CURRENT: RwLock<Language> = RwLock::new(Language::En);

pub fn current() -> Language {
    *CURRENT.read().unwrap_or_else(|e| e.into_inner())
}

pub fn select(language: Language) {
    *CURRENT.write().unwrap_or_else(|e| e.into_inner()) = language;
}

impl Language {
    pub fn site_prefix(self) -> &'static str {
        match self {
            Self::En => "",
            Self::Ja => "/ja",
        }
    }
}

// Keeping the two columns together makes omissions a compile error. The
// English forms of system actions follow macOS menu conventions.
macro_rules! native_labels {
    ($($key:ident: $en:literal, $ja:literal;)*) => {
        pub struct Labels { $(pub $key: &'static str,)* }
        impl Language {
            pub fn labels(self) -> &'static Labels {
                match self {
                    Self::En => &Labels { $($key: $en,)* },
                    Self::Ja => &Labels { $($key: $ja,)* },
                }
            }
        }
    }
}

native_labels! {
    about: "About nikothine", "nikothine について";
    description: "One home for every coding agent's setup", "コーディングエージェントの設定をまとめて管理";
    settings: "Settings…", "設定…";
    services: "Services", "サービス";
    hide: "Hide nikothine", "nikothine を非表示";
    hide_others: "Hide Others", "ほかを非表示";
    quit: "Quit nikothine", "nikothine を終了";
    file: "File", "ファイル";
    close: "Close Window", "ウインドウを閉じる";
    edit: "Edit", "編集";
    undo: "Undo", "取り消す";
    redo: "Redo", "やり直す";
    cut: "Cut", "カット";
    copy: "Copy", "コピー";
    paste: "Paste", "ペースト";
    select_all: "Select All", "すべてを選択";
    view: "View", "表示";
    fullscreen: "Enter Full Screen", "フルスクリーンにする";
    window: "Window", "ウインドウ";
    minimize: "Minimize", "しまう";
    zoom: "Zoom", "拡大／縮小";
    help: "Help", "ヘルプ";
    docs: "nikothine Documentation", "nikothine のドキュメント";
    website: "nikothine Website", "nikothine のウェブサイト";
    changelog: "Changelog", "変更履歴";
    issue: "Report an Issue…", "問題を報告…";
    unavailable: "This page is not available.", "このページは利用できません。";
    browser: "Could not open the page. Visit {url} in your browser.", "ページを開けませんでした。ブラウザーで {url} を開いてください。";
    update: "Update available…", "アップデートがあります…";
    check: "Check for updates…", "アップデートを確認…";
    reading: "Reading…", "読み込み中…";
    unread: "Not read yet", "未スキャン";
    profiles: "Switch skill profile", "スキルプロファイルを切り替え";
    manage: "Manage profiles…", "プロファイルを管理…";
    again: "Read Again", "再スキャン";
    open: "Open nikothine", "nikothine を開く";
    cancel: "Cancel", "キャンセル";
    next: "Next", "次へ";
    apply: "Apply changes", "変更を適用";
    setup: "nikothine setup", "nikothine の構成";
    repaired: "An approved repair ran. Open Activity to review or undo it.", "承認済みの修復を実行しました。「アクティビティ」で内容を確認したり、元に戻したりできます。";
    attention: "A check needs attention. Open Monitoring for details.", "確認が必要な項目があります。「監視」で詳細を確認してください。";
    notification_error: "Could not send a notification.", "通知を送信できませんでした。";
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_supported_languages_are_accepted() {
        assert_eq!(
            serde_json::from_str::<Language>(r#""ja""#).unwrap(),
            Language::Ja
        );
        assert_eq!(
            serde_json::from_str::<Language>(r#""en""#).unwrap(),
            Language::En
        );
        assert!(serde_json::from_str::<Language>(r#""../docs""#).is_err());
        assert_eq!(Language::Ja.labels().apply, "変更を適用");
        assert_eq!(Language::En.labels().apply, "Apply changes");
    }
}
