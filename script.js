const header = document.querySelector('.site-header');
const menuToggle = document.querySelector('.menu-toggle');
const navLinks = document.querySelector('.nav-links');

window.addEventListener('scroll', () => {
    header?.classList.toggle('scrolled', window.scrollY > 24);
}, { passive: true });

menuToggle?.addEventListener('click', () => {
    const isOpen = menuToggle.classList.toggle('open');
    navLinks?.classList.toggle('open', isOpen);
    menuToggle.setAttribute('aria-expanded', String(isOpen));
    menuToggle.setAttribute('aria-label', isOpen ? 'Close navigation' : 'Open navigation');
});

navLinks?.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', () => {
        navLinks.classList.remove('open');
        menuToggle?.classList.remove('open');
        menuToggle?.setAttribute('aria-expanded', 'false');
        menuToggle?.setAttribute('aria-label', 'Open navigation');
    });
});

const observedSections = document.querySelectorAll('main section[id]');
const navItems = document.querySelectorAll('.nav-links a');
if ('IntersectionObserver' in window) {
    const sectionObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                navItems.forEach(item => {
                    item.classList.toggle('active', item.getAttribute('href') === `#${entry.target.id}`);
                });
            }
        });
    }, { rootMargin: '-35% 0px -55% 0px' });
    observedSections.forEach(section => sectionObserver.observe(section));

    const revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('visible');
                revealObserver.unobserve(entry.target);
            }
        });
    }, { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach(element => revealObserver.observe(element));
} else {
    document.querySelectorAll('.reveal').forEach(element => element.classList.add('visible'));
}

const checkin = document.querySelector('#checkin');
const checkout = document.querySelector('#checkout');
const today = new Date();
const toDateValue = date => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

if (checkin && checkout) {
    checkin.min = toDateValue(today);
    checkout.min = toDateValue(today);

    checkin.addEventListener('change', () => {
        if (!checkin.value) return;
        const nextDay = new Date(`${checkin.value}T00:00:00`);
        nextDay.setDate(nextDay.getDate() + 1);
        checkout.min = toDateValue(nextDay);
        if (!checkout.value || checkout.value < checkout.min) checkout.value = checkout.min;
    });
}

const reservationForm = document.querySelector('#reservation-form');
const formStatus = document.querySelector('#form-status');
if (reservationForm && formStatus) {
    const submitButton = reservationForm.querySelector('button[type="submit"]');
    const turnstileContainer = document.querySelector('#turnstile-container');
    const config = window.KINGS_PLACE_CONFIG || {};
    const bookingUrl = config.supabaseUrl
        ? `${config.supabaseUrl.replace(/\/$/, '')}/functions/v1/booking`
        : '';
    let captchaWidgetId = null;
    let captchaToken = '';
    let submitting = false;
    let idempotencyKey = crypto.randomUUID();
    let submissionSignature = '';

    const setStatus = (message, state = 'info') => {
        formStatus.textContent = message;
        formStatus.dataset.state = state;
    };

    const loadTurnstile = () => {
        if (window.turnstile) return Promise.resolve(window.turnstile);
        return new Promise((resolve, reject) => {
            let script = document.querySelector('script[data-turnstile]');
            if (script?.dataset.loaded === 'true' && window.turnstile) {
                resolve(window.turnstile);
                return;
            }
            const onLoad = () => window.turnstile
                ? resolve(window.turnstile)
                : reject(new Error('Spam protection failed to initialize. Please reload and try again.'));
            const onError = () => reject(new Error('Spam protection could not be loaded. Check your connection or contact us by email.'));

            if (!script) {
                script = document.createElement('script');
                script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
                script.async = true;
                script.defer = true;
                script.dataset.turnstile = 'true';
                script.addEventListener('load', () => {
                    script.dataset.loaded = 'true';
                    onLoad();
                }, { once: true });
                script.addEventListener('error', onError, { once: true });
                document.head.append(script);
            } else {
                script.addEventListener('load', onLoad, { once: true });
                script.addEventListener('error', onError, { once: true });
            }
        });
    };

    const bookingApi = async payload => {
        const response = await fetch(bookingUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: config.supabaseAnonKey,
                Authorization: `Bearer ${config.supabaseAnonKey}`
            },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'The booking service could not process your request. Please try again.');
        return result;
    };

    if (!bookingUrl || !config.supabaseAnonKey || !config.turnstileSiteKey) {
        setStatus('Online booking is not configured yet. Please contact us by email.', 'error');
    } else {
        loadTurnstile().then(turnstile => {
            captchaWidgetId = turnstile.render(turnstileContainer, {
                sitekey: config.turnstileSiteKey,
                action: 'reservation',
                theme: 'light',
                size: 'flexible',
                callback: token => { captchaToken = token; },
                'expired-callback': () => {
                    captchaToken = '';
                    setStatus('Verification expired. Please complete the spam-protection check again.', 'error');
                },
                'error-callback': () => {
                    captchaToken = '';
                    setStatus('Spam protection could not verify this browser. Please reload or contact us by email.', 'error');
                }
            });
        }).catch(error => setStatus(error.message, 'error'));
    }

    reservationForm.addEventListener('submit', async event => {
        event.preventDefault();
        if (submitting) return;
        if (!reservationForm.checkValidity()) {
            reservationForm.reportValidity();
            return;
        }

        const checkinValue = reservationForm.elements.checkin.value;
        const checkoutValue = reservationForm.elements.checkout.value;
        if (checkoutValue <= checkinValue) {
            setStatus('Check-out must be after check-in.', 'error');
            reservationForm.elements.checkout.focus();
            return;
        }
        if (!bookingUrl || !config.supabaseAnonKey || !config.turnstileSiteKey) {
            setStatus('Online booking is not configured yet. Please contact us by email.', 'error');
            return;
        }
        if (captchaWidgetId === null || !captchaToken) {
            setStatus('Please complete the spam-protection check before submitting.', 'error');
            return;
        }

        const fields = new FormData(reservationForm);
        const bookingDetails = {
            name: fields.get('name'),
            email: fields.get('email'),
            phone: fields.get('phone'),
            roomType: fields.get('room'),
            checkIn: checkinValue,
            checkOut: checkoutValue
        };
        const signature = JSON.stringify(bookingDetails);
        if (submissionSignature && submissionSignature !== signature) idempotencyKey = crypto.randomUUID();
        submissionSignature = signature;
        submitting = true;
        if (submitButton) {
            submitButton.disabled = true;
            submitButton.setAttribute('aria-busy', 'true');
        }
        setStatus('Sending your reservation request securely…', 'info');
        try {
            const result = await bookingApi({
                action: 'request',
                idempotencyKey,
                ...bookingDetails,
                turnstileToken: captchaToken
            });
            if (result.requestReceived !== true || typeof result.reservationId !== 'string' || !result.reservationId) {
                throw new Error('The server did not confirm that your request was saved. Please try again.');
            }
            setStatus('Request received and saved. Your stay is pending confirmation by our team; it is not confirmed yet.', 'success');
            idempotencyKey = crypto.randomUUID();
            submissionSignature = '';
            captchaToken = '';
            reservationForm.reset();
            const todayValue = toDateValue(new Date());
            reservationForm.elements.checkin.min = todayValue;
            reservationForm.elements.checkout.min = todayValue;
        } catch (error) {
            const message = error instanceof TypeError
                ? 'Could not connect to the booking service. Please try again or contact us by email.'
                : error.message;
            setStatus(message || 'We could not save your request. Please try again or contact us by email.', 'error');
        } finally {
            captchaToken = '';
            if (window.turnstile && captchaWidgetId !== null) window.turnstile.reset(captchaWidgetId);
            submitting = false;
            if (submitButton) {
                submitButton.disabled = false;
                submitButton.removeAttribute('aria-busy');
            }
        }
    });
}

const lightbox = document.querySelector('#lightbox');
const lightboxImage = document.querySelector('#lightbox-image');
document.querySelectorAll('.gallery-item').forEach(item => {
    item.addEventListener('click', () => {
        if (!lightbox || !lightboxImage) return;
        lightboxImage.src = item.dataset.full;
        lightboxImage.alt = item.querySelector('img')?.alt || "King's Place property";
        if (typeof lightbox.showModal === 'function') lightbox.showModal();
    });
});
document.querySelector('.lightbox-close')?.addEventListener('click', () => lightbox?.close());
lightbox?.addEventListener('click', event => {
    if (event.target === lightbox) lightbox.close();
});
