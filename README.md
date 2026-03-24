# Make Your Own ChatGPT (Svelte)

## 功能
- 可自行輸入 API Key
- 可選 Provider（OpenAI / GitHub Models / Gemini）
- Model 改為選單
- 可調整 Temperature (0 ~ 2)
- 串流回覆（逐字輸出）
- 可新增、切換、刪除會話
- 本機儲存設定（localStorage）

## 啟動方式
1. 安裝依賴

	npm install

2. 啟動開發模式

	npm run dev

3. 依終端提示打開本機網址（通常是 http://localhost:5173）

## 打包
npm run build

## 注意事項
- API Key 會儲存在你本機瀏覽器 localStorage。
- 此專案是前端直連 API，請避免在公用電腦使用。

## 要不要改用 IndexedDB？
- 目前階段（只存設定值：provider、apiKey、model、temperature）不建議改。
- localStorage 優點是簡單、同步讀取、程式碼少，這個場景已足夠。
- IndexedDB 比較適合以下情況：
	1. 要儲存大量聊天紀錄（例如數百則以上）
	2. 需要全文搜尋、分頁、標籤等資料查詢
	3. 需要離線快取大量資料
- 建議：現況先維持 localStorage；若你下一步要做聊天歷史管理，再升級 IndexedDB 會更有價值。
