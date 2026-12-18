
(() => {
  const tg = window.Telegram?.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
    tg.setHeaderColor?.("#090e1c");
    tg.setBackgroundColor?.("#090e1c");
  }

  const user = tg?.initDataUnsafe?.user;
  const displayName = user
    ? [user.first_name, user.last_name].filter(Boolean).join(" ")
    : "Mehmon";

  window.CHESS_USER = {
    id: user?.id ? String(user.id) : "guest-" + Math.random().toString(36).slice(2),
    name: displayName,
    username: user?.username || "",
    photo: user?.photo_url || "",
    initData: tg?.initData || "",
    isTelegram: Boolean(user)
  };

  window.CHESS_SERVER_URL = "https://YOUR-CHESS-SERVER.onrender.com";

  window.addEventListener("DOMContentLoaded", () => {
    const name = document.getElementById("profileName");
    const avatar = document.getElementById("avatar");
    if (name) name.textContent = displayName;
    if (avatar && user?.photo_url) {
      avatar.textContent = "";
      avatar.style.backgroundImage = `url("${user.photo_url}")`;
      avatar.style.backgroundSize = "cover";
      avatar.style.backgroundPosition = "center";
    }
  });
})();
