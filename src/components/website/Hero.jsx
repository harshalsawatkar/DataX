import React from 'react';
import arrowRight from '../../assets/landing-arrow-right.svg';
import heroDot from '../../assets/landing-hero-dot.svg';
import heroPlay from '../../assets/landing-hero-play.svg';
import DataStreamConveyor from './DataStreamConveyor';

export default function Hero({ onOpenDemo }) {
  return (
    <section
      className="landing-hero relative overflow-hidden pt-28 tracking-normal md:pt-[clamp(128px,10.7vw,154px)]"
    >
      <div className="relative mx-auto flex max-w-[1440px] flex-col items-center px-5 sm:px-8">
        <div className="flex flex-col items-center gap-5 text-center md:gap-6">
          <div className="landing-volt-bg inline-flex items-center gap-[5px] rounded-full px-2 py-0.5 text-[11px] font-semibold leading-[1.4]">
            <img src={heroDot} alt="" width="6" height="6" />
            AI rule engine for enterprise data
          </div>

          <h1 className="landing-hero-h1 text-[clamp(46px,6.9vw,96px)]">
            Bad data <span className="volt-span">stops here.</span>
          </h1>

          <p className="max-w-[690px] text-base leading-relaxed text-[#A6ADC2] md:text-[19px]">
            DataX checks every row against rules you describe in plain English, and holds
            the ones that fail before they reach SAP, your warehouse or your AI.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button type="button" className="landing-demo-button" onClick={onOpenDemo}>
              Book a demo
              <img src={arrowRight} alt="" width="16" height="16" />
            </button>
            <button
              type="button"
              className="landing-secondary-button"
              onClick={() => document.getElementById('how-it-works')?.scrollIntoView({ behavior: 'smooth' })}
            >
              <img src={heroPlay} alt="" width="14" height="14" />
              See how it works
            </button>
          </div>
        </div>
        <DataStreamConveyor />
      </div>
    </section>
  );
}
