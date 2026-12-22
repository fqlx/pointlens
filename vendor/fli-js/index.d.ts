// Public surface of the pinned browser build. Only fields used by PointLens.
export const SeatType: {ECONOMY:1;PREMIUM_ECONOMY:2;BUSINESS:3;FIRST:4};
interface Options {seat: number;isOneWay:boolean}
interface Segment {origin:string;dest:string;depDate:string;airline:string;flightNumber:string}
export function encodeTfsSegment(origin:string | readonly string[], dest:string | readonly string[],date:string,options:{maxStops:number}): Uint8Array;
export function encodeTfsPayload(segments:Uint8Array,options:Options):string;
export function pageUrl(tfs:string,currency:string,language:string,country:string):string;
export function buildTfsToken(segments:Segment[][],options:Options):string;
export function extractPayload(html:string):unknown;
export function parseFlightRow(row:unknown[]):{
  price:number|null;
  currency:string|null;
  duration:number;
  stops:number;
  mixed_cabin:boolean|null;
  self_transfer:boolean|null;
  primary_airline_name:string|null;
  legs:{
    airline:string;
    flight_number:string;
    departure_airport:string;
    arrival_airport:string;
    cabin:number|null;
  }[];
};
