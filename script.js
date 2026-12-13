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
    reservationForm.addEventListener('submit', event => {
        event.preventDefault();
        if (!reservationForm.checkValidity()) {
            reservationForm.reportValidity();
            return;
        }
        formStatus.textContent = 'Thank you. Your reservation request is ready for submission.';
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
