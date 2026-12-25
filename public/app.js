(() => {
  const STORAGE_KEY = 'pentacle_expo_2027_ticket';
  let currentTicket = null;
  let isSubmitting = false;

  const screens = {
    welcome: document.getElementById('screen-welcome'),
    register: document.getElementById('screen-register'),
    success: document.getElementById('screen-success'),
  };

  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => {
      el.classList.toggle('active', key === name);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showToast(message) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => {
      toast.hidden = true;
    }, 2600);
  }

  function renderTicket(ticket) {
    currentTicket = ticket;
    document.getElementById('ticket-customer-name').textContent = ticket.fullName;
    document.getElementById('ticket-token-number').textContent = ticket.tokenNumber;
    document.getElementById('ticket-meta-name').textContent = ticket.fullName;
    document.getElementById('ticket-meta-date').textContent = ticket.registrationDate;

    // Persist in URL + localStorage so refreshing never creates a new token
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ticket));
      const url = new URL(window.location.href);
      url.searchParams.set('token', ticket.tokenNumber);
      history.replaceState(null, '', url.toString());
    } catch (_) {}
  }

  // Navigation buttons
  document.getElementById('btn-start-register').addEventListener('click', () => showScreen('register'));
  document.getElementById('btn-back-welcome').addEventListener('click', () => showScreen('welcome'));
  document.getElementById('btn-new-visitor').addEventListener('click', () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
      const url = new URL(window.location.href);
      url.searchParams.delete('token');
      history.replaceState(null, '', url.toString());
    } catch (_) {}
    document.getElementById('expo-form').reset();
    document.querySelectorAll('.input-group').forEach((g) => g.classList.remove('invalid'));
    document.querySelectorAll('.error-msg').forEach((e) => (e.textContent = ''));
    currentTicket = null;
    showScreen('register');
  });

  // Restore ticket on page refresh (?token=PN-2027-XXXX or localStorage)
  async function restoreSession() {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    if (urlToken) {
      try {
        const res = await fetch(`/api/ticket/${encodeURIComponent(urlToken)}`);
        if (res.ok) {
          const data = await res.json();
          if (data.success && data.ticket) {
            renderTicket(data.ticket);
            showScreen('success');
            return;
          }
        }
      } catch (_) {}
    }

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.tokenNumber && urlToken) {
          renderTicket(parsed);
          showScreen('success');
        }
      }
    } catch (_) {}
  }
  restoreSession();

  // Form validation
  const form = document.getElementById('expo-form');

  function setFieldError(name, msg) {
    const errEl = document.getElementById(`err-${name}`);
    const group = document.querySelector(`[data-field="${name}"]`);
    if (errEl) errEl.textContent = msg;
    if (group) group.classList.toggle('invalid', Boolean(msg));
  }

  function validateForm() {
    let valid = true;
    const fullName = document.getElementById('fullName').value.trim();
    const mobile = document.getElementById('mobile').value.replace(/\D/g, '');
    const address = document.getElementById('address').value.trim();
    const email = document.getElementById('email').value.trim();
    const consent = document.getElementById('consent').checked;

    if (fullName.length < 2) {
      setFieldError('fullName', 'Please enter your full name.');
      valid = false;
    } else setFieldError('fullName', '');

    if (mobile.length < 7 || mobile.length > 15) {
      setFieldError('mobile', 'Please enter a valid mobile number.');
      valid = false;
    } else setFieldError('mobile', '');

    if (address.length < 5) {
      setFieldError('address', 'Please enter your complete address.');
      valid = false;
    } else setFieldError('address', '');

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFieldError('email', 'Please enter a valid email address.');
      valid = false;
    } else setFieldError('email', '');

    if (!consent) {
      setFieldError('consent', 'Please agree to the privacy notice to continue.');
      valid = false;
    } else setFieldError('consent', '');

    return valid;
  }

  // Clear inline error as user types
  ['fullName', 'mobile', 'address', 'email'].forEach((id) => {
    document.getElementById(id).addEventListener('input', () => setFieldError(id, ''));
  });
  document.getElementById('consent').addEventListener('change', () => setFieldError('consent', ''));

  // Submit Registration
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isSubmitting) return;

    const globalError = document.getElementById('form-global-error');
    globalError.hidden = true;

    if (!validateForm()) return;

    isSubmitting = true;
    const btn = document.getElementById('btn-submit');
    const btnText = btn.querySelector('.btn-text');
    const btnArrow = btn.querySelector('.btn-arrow');
    const spinner = btn.querySelector('.spinner');
    btn.disabled = true;
    btnText.textContent = 'REGISTERING...';
    btnArrow.hidden = true;
    spinner.hidden = false;

    try {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: document.getElementById('fullName').value.trim(),
          countryCode: document.getElementById('countryCode').value,
          mobile: document.getElementById('mobile').value.trim(),
          address: document.getElementById('address').value.trim(),
          email: document.getElementById('email').value.trim(),
          consent: document.getElementById('consent').checked,
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        if (data.errors) {
          Object.entries(data.errors).forEach(([k, msg]) => setFieldError(k, msg));
        } else {
          globalError.textContent = data.error || 'Unable to complete registration. Please try again.';
          globalError.hidden = false;
        }
        return;
      }

      renderTicket(data.ticket);
      showScreen('success');
      if (!data.duplicate) {
        launchCelebration();
      } else {
        showToast('Existing registration retrieved!');
      }
    } catch (_) {
      globalError.textContent = 'Connection error. Please check your internet and try again.';
      globalError.hidden = false;
    } finally {
      isSubmitting = false;
      btn.disabled = false;
      btnText.textContent = 'COMPLETE MY REGISTRATION';
      btnArrow.hidden = false;
      spinner.hidden = true;
    }
  });

  // Subtle gold & navy celebration confetti
  function launchCelebration() {
    const canvas = document.getElementById('celebration-canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ['#D6B66A', '#E8D299', '#172C83', '#101B45', '#FFFFFF'];
    const pieces = Array.from({ length: 70 }, () => ({
      x: Math.random() * canvas.width,
      y: -15 - Math.random() * 100,
      w: 5 + Math.random() * 5,
      h: 4 + Math.random() * 5,
      color: colors[Math.floor(Math.random() * colors.length)],
      vy: 2.2 + Math.random() * 3.2,
      vx: (Math.random() - 0.5) * 2.2,
      rot: Math.random() * 360,
      vrot: (Math.random() - 0.5) * 6,
    }));

    let frame = 0;
    function tick() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      pieces.forEach((p) => {
        p.y += p.vy;
        p.x += p.vx;
        p.rot += p.vrot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.globalAlpha = Math.max(0, 1 - frame / 140);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      frame++;
      if (frame < 140) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    tick();
  }

  // Generate & download branded PNG Digital Ticket via HTML5 Canvas
  document.getElementById('btn-save-ticket').addEventListener('click', async () => {
    if (!currentTicket) return;
    showToast('Generating your digital ticket...');

    const W = 900;
    const H = 1280;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Soft Ivory background
    ctx.fillStyle = '#F8F7F2';
    ctx.fillRect(0, 0, W, H);

    // Top Navy Header
    const grad = ctx.createLinearGradient(0, 0, W, 420);
    grad.addColorStop(0, '#0B1333');
    grad.addColorStop(0.6, '#101B45');
    grad.addColorStop(1, '#172C83');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, 420);

    // Load Official Logo
    const logo = await loadImage('/images/logo.jpg').catch(() => null);
    if (logo) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(W / 2, 130, 68, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#D6B66A';
      ctx.stroke();
      ctx.clip();
      const s = 220;
      ctx.drawImage(logo, W / 2 - s / 2, 130 - s / 2, s, s);
      ctx.restore();
    }

    // Header Text
    ctx.textAlign = 'center';
    ctx.fillStyle = '#D6B66A';
    ctx.font = '600 20px Inter, sans-serif';
    ctx.fillText('JUBILANT TAMILNADU 2027', W / 2, 250);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 40px Georgia, serif';
    ctx.fillText('PENTACLE NEWYORK COMPANY', W / 2, 312);

    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.font = '400 22px Inter, sans-serif';
    ctx.fillText('CODISSIA Trade Fair Complex, Coimbatore', W / 2, 358);

    // Ticket White Card
    roundRect(ctx, 70, 470, W - 140, 620, 32);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#D6B66A';
    ctx.stroke();

    ctx.fillStyle = '#9F7E34';
    ctx.font = '700 20px Inter, sans-serif';
    ctx.fillText('OFFICIAL DIGITAL LUCKY DRAW TICKET', W / 2, 550);

    ctx.fillStyle = '#5A647E';
    ctx.font = '400 24px Inter, sans-serif';
    ctx.fillText('Welcome,', W / 2, 616);

    ctx.fillStyle = '#101B45';
    ctx.font = '700 44px Georgia, serif';
    ctx.fillText(currentTicket.fullName, W / 2, 676);

    // Token Box
    roundRect(ctx, 140, 728, W - 280, 128, 20);
    ctx.fillStyle = '#F8F7F2';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#D6B66A';
    ctx.stroke();

    ctx.fillStyle = '#5A647E';
    ctx.font = '700 18px Inter, sans-serif';
    ctx.fillText('UNIQUE TOKEN NUMBER', W / 2, 772);

    ctx.fillStyle = '#101B45';
    ctx.font = '700 56px Inter, monospace';
    ctx.fillText(currentTicket.tokenNumber, W / 2, 830);

    // Meta line
    ctx.fillStyle = '#5A647E';
    ctx.font = '500 22px Inter, sans-serif';
    ctx.fillText(`Registered: ${currentTicket.registrationDate}  •  ${currentTicket.registrationTime}`, W / 2, 926);

    ctx.fillStyle = '#101B45';
    ctx.font = '600 22px Inter, sans-serif';
    ctx.fillText('Keep your unique token safe for the lucky draw!', W / 2, 1004);

    ctx.fillStyle = '#5A647E';
    ctx.font = '400 18px Inter, sans-serif';
    ctx.fillText('With warm wishes, TEAM PENTACLE NEWYORK COMPANY', W / 2, 1044);

    // Footer disclaimer
    ctx.fillStyle = '#5A647E';
    ctx.font = '400 18px Inter, sans-serif';
    ctx.fillText('Lucky draw eligibility follows approved company event policies.', W / 2, 1170);

    const link = document.createElement('a');
    link.download = `Pentacle_Newyork_${currentTicket.tokenNumber}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast('Digital ticket saved!');
  });

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Share Registration
  document.getElementById('btn-share-ticket').addEventListener('click', async () => {
    if (!currentTicket) return;
    const shareText = `I registered at Pentacle Newyork Company — Jubilant Tamilnadu 2027!\nMy Lucky Draw Token: ${currentTicket.tokenNumber}`;
    const shareUrl = `${window.location.origin}/?token=${encodeURIComponent(currentTicket.tokenNumber)}`;

    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Pentacle Newyork — Expo 2027 Ticket',
          text: shareText,
          url: shareUrl,
        });
        return;
      } catch (_) {}
    }

    try {
      await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
      showToast('Ticket details copied to clipboard!');
    } catch (_) {
      showToast('Token: ' + currentTicket.tokenNumber);
    }
  });
})();

