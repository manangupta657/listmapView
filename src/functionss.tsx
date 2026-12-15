import { Cluster, Clusters, FlattenedData } from "./types";

import axios from "axios";
import { colors } from "./constants";
import dayjs from "dayjs";

export function formatDate(date: string) {
  const formatedDate = dayjs(date).format("hh:mm a")
  return formatedDate;
}

export function formatDuration(start_time: string, end_time: string) {
  const date1 = dayjs(start_time).format("hh:mm a");
  const date2 = dayjs(end_time).format("hh:mm a");

  if (date1 === date2){
    return date1
  }
  else{
    return `${date1} - ${date2}`
  }
}

export async function getClusters(date: string, searchParams: URLSearchParams) {
  const id = searchParams.get("id")
  const token = searchParams.get("token")
  const url = searchParams.get("url")
  const name = searchParams.get("name")
  const startFromAttendance = searchParams.get("startFromAttendance")

  if (!id) {
    alert("No Id Provided")
    return
  }

  // ?source=cards → plot the raw Location cards instead of the clustered API
  if (searchParams.get("source") === "cards" && url) {
    return getLocationCards(id, date, url, token, name)
  }

  let requestUrl = `https://be.platform.simplifii.com/api/v1/custom/locationCluster?creator=${id}&date=${date}`;
  if (token){
    requestUrl += `&token=${token}`
  }
  if (url){
    requestUrl += `&url=${url}`
  }
  if (name){
    requestUrl += `&name=${name}`
  }
  if (startFromAttendance){
    requestUrl += `&startFromAttendance=${startFromAttendance}`
  }

  const response = await axios.get(requestUrl);
  return response?.data
}

type LocationCard = { lat: number; lng: number; recorded_at: string; dvfga_formatted_address?: string; dvfga_locality?: string };

/**
 * Raw GPS readings from `<url>/cards?type=Location`, one cluster per reading
 * (zero-length stop). The GPS clean-up then turns them into stops and drives.
 */
async function getLocationCards(id: string, date: string, url: string, token: string | null, name: string | null) {
  const base = url.replace(/\/+$/, "")
  const cards: LocationCard[] = []
  for (let page = 1; page <= 20; page++) {
    const requestUrl = `${base}/cards?type=Location&sort_by=+datetime1&items_per_page=500&page=${page}` +
      `&creator=${id}&dateis___recorded_at=${date}` +
      `&show_columns=string1%2Cstring5%2Cstring6%2Cstring9%2Ctext1%2Cdatetime1%2Cfloat1%2Cfloat2%2Cbool3` +
      (token ? `&token=${token}` : "")
    const res = await axios.get(requestUrl)
    cards.push(...(res?.data?.response?.data ?? []))
    const pagination = res?.data?.response?.pagination
    if (!pagination || pagination.current_page >= pagination.last_page) break
  }

  const data: Clusters = cards
    .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng) && c.recorded_at)
    .sort((a, b) => a.recorded_at.localeCompare(b.recorded_at))
    .map((c) => ({
      lat: c.lat,
      lng: c.lng,
      address: c.dvfga_formatted_address || c.dvfga_locality || "",
      start_time: c.recorded_at,
      end_time: c.recorded_at,
      route_to_next_cluster: [],
    }))

  return { msg: name ?? "", response: { data } }
}

//2023-07-24

export function getFlattenedData(locationData: Clusters){
  const flattenedData: FlattenedData[] = locationData.reduce((accumulator, currentLocation, index) => {
    const flatRouteData: FlattenedData[] = currentLocation.route_to_next_cluster.map(
      (step) => ({
        lat: step.lat,
        lng: step.lng,
        address: step.address,
        full_address: step.full_address,
        type: "route",
        color: colors[index],
        datetime: step.datetime1,
      })
    );
  
    const flatHalt: FlattenedData = {
        lat: currentLocation.lat,
        lng: currentLocation.lng,
        address: currentLocation.address,
        full_address: currentLocation.full_address,
        stoppageIndex: currentLocation.stoppageIndex,
        type: "halt",
        color: colors[index],
        start_time: currentLocation.start_time,
        end_time: currentLocation.end_time,
        id: index + 1
    }
        
  
    return [...accumulator, flatHalt, ...flatRouteData]
  }, [] as FlattenedData[]);

  return flattenedData
}

export function getPolylinesData(data: Clusters | FlattenedData[]) {
  return data.map((item) => ({ lat: item.lat, lng: item.lng, address: item.address }));
}


export function getDuration(start_time: string, end_time: string) {
  const date1 = dayjs(start_time);
  const date2 = dayjs(end_time);
  let duration = ""
  if (date2.diff(date1, "hours")){
    duration =  date2.diff(date1, "hours", true).toFixed(2).toString() + " hrs"
  } else{
    if (date2.diff(date1, "minutes", true) < 1){
      return date1.format("hh:mm a")
    }
    else{
      duration =  date2.diff(date1, "minutes", true).toFixed(0).toString() + " mins"
    }
  }

  return `${duration} (${date1.format("hh:mm a")} - ${date2.format("hh:mm a")})`

  // return formatedDate;

}


export const getTransformedLocationForList = (location:Cluster) => {
  return {
    lat: location.lat,
    lng: location.lng,
    address: location.address,
    datetime1: location.start_time,
  }
}