# 心智圖

用 Google 帳號登入、以邀請碼多人同步編輯的心智圖。

- 網頁：純 HTML／CSS／JavaScript，放在 GitHub Pages，不需要編譯
- 登入：Firebase Authentication（Google）
- 儲存與同步：Firebase Realtime Database

網站：<https://iceliu7314.github.io/mindmap/>

`js/firebase-config.js` 的 `apiKey` 留空時，網站以「示範模式」執行，資料只存在瀏覽器。

修改 `database.rules.json` 後，要自己貼到 Firebase 主控台發布，上傳到 GitHub 不會自動更新規則。

## 從頭架設一份（都在瀏覽器完成）

### 1. 建立 Firebase 專案

1. 到 <https://console.firebase.google.com> 建立專案。
2. **Authentication** → 開始使用 → 登入方式 → 啟用 **Google**。
3. **Realtime Database**（不是 Firestore）→ 建立資料庫 → 選離你近的位置，例如新加坡 → 選「鎖定模式」。
4. 在 Realtime Database 的「規則」分頁，把內容全部換成 `database.rules.json` 的內容，按「發布」。
5. **專案設定** → 您的應用程式 → 新增網頁應用程式（`</>`），把顯示的 `apiKey`、`authDomain`、`databaseURL`、`projectId`、`appId` 填進 `js/firebase-config.js`。

如果設定值裡沒有 `databaseURL`，到 Realtime Database 頁面複製最上方的網址。

### 2. 放上 GitHub Pages

1. 在 GitHub 建立新的儲存庫。免費帳號要用 Pages，儲存庫必須是公開的。
2. 「Add file → Upload files」，把這個資料夾**裡面**的所有內容拖進去（`index.html` 要在最外層），按 Commit。
3. **Settings → Pages** → Source 選「Deploy from a branch」→ 選 `main`、`/ (root)` → Save。
4. 約一兩分鐘後，網站會在 `https://你的帳號.github.io/儲存庫名稱/`。

### 3. 允許這個網址登入

回到 Firebase：**Authentication → 設定 → 授權網域** → 新增 `你的帳號.github.io`（不含 `https://` 和後面的路徑）。

## 權限

- 只有成員讀得到圖；要成為成員，必須有目前有效的邀請碼。
- 擁有者可以更換邀請碼、移除成員、刪除整張圖。移除成員時邀請碼會自動更換。
- 受邀者可以編輯所有節點和圖的名稱，也看得到邀請碼。
- `firebase-config.js` 的值不是密碼，可以公開；保護資料的是 `database.rules.json`，所以步驟 1-4 一定要做。

## 版面設定

左上角的「版面設定」會跟著每張圖儲存，所有成員看到的相同。

- **分布方式：** 左右展開、全部向右、全部向左、全部向下。
- **自動格線：** 同層節點自動對齊。
- **自由拖動：** 節點可放在任何位置，可選擇是否對齊格線。

## 選取多個節點

- 按住 Shift 拖曳空白處，或按工具列的「框選」後拖曳空白處。拖到邊緣會自動捲動。
- Ctrl + 點節點可加入或移出選取，Ctrl + A 全選。
- 拖曳其中一個節點會整組移動；改顏色和刪除也會套用到整組。

## 更新程式

修改程式後，把 `index.html` 裡所有 `v=` 的數字一起加一再上傳，瀏覽器才不會混用新舊檔案。

網址加上 `?demo` 會進入示範模式，不會碰到正式資料。

## 同步的行為

- 不同節點可以同時編輯。同一個節點有人在編輯時，其他人會看到提示，暫時不能改。
- 斷線時的修改會在重新連線後送出，但離線時關掉或重新整理網頁會遺失還沒送出的修改。

## 在自己電腦預覽

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1
```

然後開啟 <http://localhost:5173/>。示範模式下，開兩個分頁就能模擬兩位使用者。
