package com.happyfamily.todayweather;

/** 기관 비교 위젯(기준 지역을 기상청·노르웨이 MET 예보로, 2×2 · 4×2) */
public class AgencyWidget extends WeatherWidget {
    @Override
    protected int mode() { return 2; }
}
