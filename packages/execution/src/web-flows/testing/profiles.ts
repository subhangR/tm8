// Site profiles for the local mock sites. A real site gets its own profile (and,
// where its pages do not fit a profile, its own adapter code) after the owner has
// cleared that site; see docs/web-flows/README.md "Real-site prerequisites".

import type { ArrivalFormSiteProfile } from '../arrival-form.js';
import type { CheckinSiteProfile } from '../checkin.js';
import type { FlightSiteProfile } from '../flights.js';
import type { HotelSiteProfile } from '../hotels.js';
import type { ShopSiteProfile } from '../shopping.js';

const tid = (id: string) => `[data-testid="${id}"]`;
const named = (n: string) => `[name="${n}"]`;
const payment = { savedCard: tid('saved-card'), cvv: named('card_cvv'), bankOtp: named('bank_otp'), bankVerify: tid('bank-verify') };

export function mockAirProfile(base: string): FlightSiteProfile {
  return {
    base,
    searchUrl: `${base}/`,
    payLabel: 'Pay now',
    sel: {
      from: named('from'),
      to: named('to'),
      date: named('date'),
      pax: named('pax'),
      search: tid('search'),
      resultRow: 'li.flight',
      resultFields: { id: '@data-id', carrier: '.carrier', flightNo: '.flight-no', times: '.times', stops: '.stops', price: '.price' },
      selectResult: (id) => tid(`select-${id}`),
      passengerName: (n) => named(`name_${n}`),
      passengerPassport: (n) => named(`passport_${n}`),
      email: named('email'),
      continue: tid('continue'),
      summary: tid('summary'),
      total: tid('total'),
      payment,
      pay: tid('pay'),
      pnr: tid('pnr'),
      eticketLink: tid('eticket'),
      ticketRow: 'li.ticket',
      ticketFields: { name: '.name', number: '.ticket-number' },
    },
  };
}

export function mockCheckinProfile(base: string): CheckinSiteProfile {
  return {
    checkinUrl: `${base}/checkin`,
    eticketUrl: (pnr) => `${base}/eticket?pnr=${encodeURIComponent(pnr)}`,
    checkinLabel: 'Check in',
    currency: 'INR',
    sel: {
      pnr: named('pnr'),
      lastName: named('last_name'),
      find: tid('find'),
      passport: (n) => named(`passport_${n}`),
      nationality: (n) => named(`nationality_${n}`),
      continue: tid('continue'),
      seatMap: tid('seatmap'),
      seatHeading: 'h1',
      seat: 'a.seat',
      seatFields: { seat: '@data-seat', kind: '@data-kind', fee: '@data-fee' },
      pickSeat: (seat) => tid(`seat-${seat}`),
      summary: tid('summary'),
      total: tid('total'),
      dangerousGoods: tid('dg-ack'),
      payment,
      checkin: tid('checkin'),
      boardingPasses: tid('boarding-passes'),
      boardingPass: 'section.bp',
      boardingFields: { name: '.name', seat: '.seat-no', gate: '.gate', boarding: '.boarding', barcode: '.barcode' },
      ticketRow: 'li.ticket',
      ticketFields: { name: '.name', number: '.ticket-number' },
    },
  };
}

export function mockStayProfile(base: string): HotelSiteProfile {
  return {
    searchUrl: `${base}/`,
    payLabel: 'Confirm booking',
    sel: {
      city: named('city'),
      checkin: named('checkin'),
      checkout: named('checkout'),
      guests: named('guests'),
      search: tid('search'),
      hotelRow: 'li.hotel',
      hotelFields: { id: '@data-id', name: '.name', rating: '.rating', night: '.night', price: '.price' },
      openHotel: (id) => tid(`rooms-${id}`),
      roomRow: 'li.room',
      roomFields: { id: '@data-id', name: '.name', refund: '.refund', price: '.price' },
      chooseRoom: (id) => tid(`book-${id}`),
      guestName: named('name'),
      guestEmail: named('email'),
      guestPhone: named('phone'),
      continue: tid('continue'),
      summary: tid('summary'),
      total: tid('total'),
      payment,
      pay: tid('pay'),
      confirmation: tid('ref'),
    },
  };
}

export function mockArrivalProfile(base: string): ArrivalFormSiteProfile {
  return {
    startUrl: `${base}/`,
    submitLabel: 'Submit declaration',
    sel: {
      email: named('email'),
      phone: named('phone'),
      sendOtp: tid('send-otp'),
      otp: named('otp'),
      verify: tid('verify'),
      fullName: named('full_name'),
      passport: named('passport_number'),
      nationality: named('nationality'),
      dateOfBirth: named('date_of_birth'),
      flightNumber: named('flight_number'),
      arrivalDate: named('arrival_date'),
      seatNumber: named('seat_number'),
      departureCountry: named('departure_country'),
      address: named('address_in_india'),
      localPhone: named('phone'),
      symptoms: (a) => tid(`symptoms-${a}`),
      consent: tid('consent'),
      continue: tid('continue'),
      summary: tid('summary'),
      submit: tid('submit'),
      ackRef: tid('ack-ref'),
      ackDownload: tid('ack-download'),
    },
  };
}

export function mockShopProfile(name: string, base: string): ShopSiteProfile {
  return {
    name,
    searchUrl: `${base}/`,
    productUrl: (id) => `${base}/product?id=${encodeURIComponent(id)}`,
    placeOrderLabel: 'Place order',
    sel: {
      query: named('q'),
      search: tid('search'),
      noResults: tid('no-results'),
      productRow: 'li.product',
      productFields: { id: '@data-id', title: '.title', price: '.price', rating: '.rating', stock: '.stock' },
      inStockText: 'In stock',
      sizeSelect: named('size'),
      sizeOption: `${named('size')} option`,
      quantity: named('qty'),
      addToCart: tid('add'),
      checkout: tid('checkout'),
      loginEmail: named('email'),
      loginPassword: named('password'),
      login: tid('login'),
      guest: tid('guest'),
      fullName: named('full_name'),
      line1: named('line1'),
      city: named('city'),
      pincode: named('pincode'),
      phone: named('phone'),
      continue: tid('continue'),
      summary: tid('summary'),
      total: tid('total'),
      payment,
      placeOrder: tid('place-order'),
      orderId: tid('order-id'),
    },
  };
}
