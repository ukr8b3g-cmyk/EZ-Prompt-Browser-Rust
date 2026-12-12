// Microsoft Fluent System Icons (MIT); see assets/ez/fluent-menu-icons-LICENSE.txt.
// Upstream: https://github.com/microsoft/fluentui-system-icons/tree/e4d15eae757a9b04c9b22186c0b1806f7a7134cc
pub(super) fn mask(name: &str) -> Option<&'static [u8; 1024]> {
    match name {
        "image" => Some(include_bytes!("menu-icons/image.alpha")), // assets/Image/SVG/ic_fluent_image_16_regular.svg
        "compare" => Some(include_bytes!("menu-icons/compare.alpha")), // assets/Image%20Multiple/SVG/ic_fluent_image_multiple_16_regular.svg
        "explore" => Some(include_bytes!("menu-icons/explore.alpha")), // assets/Folder%20Open/SVG/ic_fluent_folder_open_16_regular.svg
        "copy" => Some(include_bytes!("menu-icons/copy.alpha")), // assets/Copy/SVG/ic_fluent_copy_16_regular.svg
        "prompt" => Some(include_bytes!("menu-icons/prompt.alpha")), // assets/Document%20Text/SVG/ic_fluent_document_text_16_regular.svg
        "cut" => Some(include_bytes!("menu-icons/cut.alpha")), // assets/Cut/SVG/ic_fluent_cut_16_regular.svg
        "paste" => Some(include_bytes!("menu-icons/paste.alpha")), // assets/Clipboard%20Paste/SVG/ic_fluent_clipboard_paste_16_regular.svg
        "delete" => Some(include_bytes!("menu-icons/delete.alpha")), // assets/Delete/SVG/ic_fluent_delete_16_regular.svg
        "rename" => Some(include_bytes!("menu-icons/rename.alpha")), // assets/Rename/SVG/ic_fluent_rename_16_regular.svg
        "new_folder" => Some(include_bytes!("menu-icons/new_folder.alpha")), // assets/Folder%20Add/SVG/ic_fluent_folder_add_16_regular.svg
        "folder_copy" => Some(include_bytes!("menu-icons/folder_copy.alpha")), // assets/Folder%20Arrow%20Right/SVG/ic_fluent_folder_arrow_right_16_regular.svg
        "folder_move" => Some(include_bytes!("menu-icons/folder_move.alpha")), // assets/Folder%20Arrow%20Left/SVG/ic_fluent_folder_arrow_left_16_regular.svg
        "zip" => Some(include_bytes!("menu-icons/zip.alpha")), // assets/Archive/SVG/ic_fluent_archive_16_regular.svg
        "print" => Some(include_bytes!("menu-icons/print.alpha")), // assets/Print/SVG/ic_fluent_print_16_regular.svg
        "external" => Some(include_bytes!("menu-icons/external.alpha")), // assets/Open/SVG/ic_fluent_open_16_regular.svg
        "send" => Some(include_bytes!("menu-icons/send.alpha")), // assets/Send/SVG/ic_fluent_send_16_regular.svg
        "select" => Some(include_bytes!("menu-icons/select.alpha")), // assets/Checkbox%20Checked/SVG/ic_fluent_checkbox_checked_16_regular.svg
        "favorite" => Some(include_bytes!("menu-icons/favorite.alpha")), // assets/Star/SVG/ic_fluent_star_16_regular.svg
        "unfavorite" => Some(include_bytes!("menu-icons/unfavorite.alpha")), // assets/Star%20Off/SVG/ic_fluent_star_off_16_regular.svg
        "tag" => Some(include_bytes!("menu-icons/tag.alpha")), // assets/Tag/SVG/ic_fluent_tag_16_regular.svg
        "color" => Some(include_bytes!("menu-icons/color.alpha")), // assets/Color/SVG/ic_fluent_color_16_regular.svg
        "invert" => Some(include_bytes!("menu-icons/invert.alpha")), // assets/Arrow%20Swap/SVG/ic_fluent_arrow_swap_16_regular.svg
        _ => None,
    }
}
