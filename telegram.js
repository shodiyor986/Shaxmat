
const TELEGRAM = window.Telegram?.WebApp;

// Render serveringizning haqiqiy HTTPS manzilini yozing.
window.CHESS_SERVER_URL = "https://YOUR-CHESS-SERVER.onrender.com";

window.CHESS_USER = {
  id: null,
  name: "Mehmon",
  username: "",
  photo: "",
  initData: "",
  isTelegram: false
};

function initializeTelegram() {
  if (!TELEGRAM) {
    updateProfile();
    return;
  }

  TELEGRAM.ready();
  TELEGRAM.expand();

  const user = TELEGRAM.initDataUnsafe?.user;

  if (user) {
    window.CHESS_USER = {
      id: String(user.id),
      name: [user.first_name, user.last_name]
        .filter(Boolean).join(" "),
      username: user.username || "",
      photo: user.photo_url || "",
      initData: TELEGRAM.initData || "",
      isTelegram: true
    };
  }

  try {
    TELEGRAM.setHeaderColor("#10151e");
    TELEGRAM.setBackgroundColor("#10151e");
  } catch (error) {
    console.warn("Telegram appearance:", error);
  }

  updateProfile();
}

function updateProfile() {
  const user = window.CHESS_USER;

  const nameElement = document.getElementById("userName");
  const avatar = document.getElementById("avatar");
  const status = document.getElementById("userStatus");

  if (nameElement) {
    nameElement.textContent = user.name;
  }

  if (avatar) {
    if (user.photo) {
      avatar.innerHTML = "";
      const image = document.createElement("img");
      image.src = user.photo;
      image.alt = "Profile";
      image.style.width = "100%";
      image.style.height = "100%";
      image.style.objectFit = "cover";
      image.style.borderRadius = "50%";
      avatar.appendChild(image);
    } else {
      avatar.textContent = "♙";
    }
  }

  if (status) {
    status.textContent = user.isTelegram
      ? "Telegram orqali ulangan"
      : "Mehmon rejimi";
  }
}

initializeTelegram();
