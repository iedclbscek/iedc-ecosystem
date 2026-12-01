import { createElement, useEffect, useState } from 'react';
import { motion as Motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { FaLinkedinIn, FaTwitter, FaArrowRight } from 'react-icons/fa';
import { getTeamPreview } from '../../services/teamService.js';
import { useCloudinaryImage } from '../../utils/cloudinaryImage';

const TeamPreviewSection = () => {
  const [preview, setPreview] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const loadPreview = async () => {
      try {
        const members = await getTeamPreview(controller.signal);
        if (!controller.signal.aborted) setPreview({ members });
      } catch {
        if (!controller.signal.aborted) setPreview({ members: [], error: true });
      }
    };
    loadPreview();
    return () => controller.abort();
  }, [retry]);

  return (
    <section id="team" className="py-32 bg-bg-main border-t border-gray-200">
      <div className="container mx-auto px-6">
        
        {/* Header: Executive Style */}
        <div className="flex flex-col md:flex-row justify-between items-end mb-16 gap-8">
          <div className="max-w-full min-w-0">
            <span className="text-accent font-mono font-bold tracking-widest text-sm uppercase mb-4 block">
              LEADERSHIP_COUNCIL
            </span>
            <h2 className="text-5xl md:text-6xl font-black text-text-dark tracking-tighter leading-[0.9] [overflow-wrap:anywhere]">
              VISIONARIES <br />
              <span className="text-gray-400">& EXECUTORS.</span>
            </h2>
          </div>
          
          <div className="hidden md:block">
            <Link 
              to="/team" 
              className="group flex items-center gap-2 font-mono text-sm font-bold text-text-dark border-b-2 border-transparent hover:border-accent transition-all pb-1"
            >
              FULL_ROSTER
              <FaArrowRight className="group-hover:translate-x-1 transition-transform text-accent" />
            </Link>
          </div>
        </div>
        
        {/* Executive Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          {preview?.members.length > 0 ? (
            preview.members.map((member, index) => (
              <TeamCard key={member.id || index} member={member} index={index} />
            ))
          ) : (
            <div className="col-span-full px-4 py-12 text-center border-2 border-dashed border-gray-200 rounded-xl">
              <p role="status" className="font-mono text-gray-500">
                {!preview ? 'Loading leadership…' : preview.error ? 'Could not load the leadership roster.' : 'No leaders are listed in the latest roster.'}
              </p>
              {preview?.error && (
                <button type="button" className="mt-4 text-sm font-bold text-accent hover:underline" onClick={() => {
                  setPreview(null);
                  setRetry(value => value + 1);
                }}>
                  Try again
                </button>
              )}
            </div>
          )}
        </div>

        {/* Mobile CTA (only shows on small screens) */}
        <div className="mt-12 text-center md:hidden">
           <Link 
              to="/team" 
              className="inline-block px-8 py-3 bg-text-dark text-white font-mono text-xs font-bold uppercase tracking-widest"
            >
              View Full Team
            </Link>
        </div>
      </div>
    </section>
  );
};

// Sub-component: The "Executive" Card
const TeamCard = ({ member, index }) => {
  const portrait = useCloudinaryImage(member.image, 640);
  const initials = member.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const socials = [
    { href: member.linkedin, label: 'LinkedIn', Icon: FaLinkedinIn },
    { href: member.twitter, label: 'Twitter', Icon: FaTwitter },
  ].filter(({ href }) => href);

  return (
    <Motion.div
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.1, duration: 0.5 }}
      viewport={{ once: true }}
      className="group relative h-[400px] w-full cursor-pointer overflow-hidden bg-gray-100"
    >
      {/* 1. Image Layer */}
      {portrait.src ? (
        <img
          {...portrait}
          alt={member.name}
          loading="lazy"
          className="h-full w-full object-cover transition-transform duration-700 ease-out will-change-transform group-hover:scale-110 grayscale group-hover:grayscale-0"
        />
      ) : (
        <div aria-hidden="true" className="flex h-full w-full items-center justify-center bg-gray-900">
          <span className="text-7xl font-black text-white">{initials}</span>
        </div>
      )}

      {/* 2. Gradient Overlay (Always visible but stronger at bottom) */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent opacity-80 transition-opacity duration-300 group-hover:opacity-90"></div>

      {/* 3. Text Content (Bottom Aligned) */}
      <div className="absolute bottom-0 left-0 w-full p-6 translate-y-2 transform transition-transform duration-300 group-hover:translate-y-0">
        
        {/* Role Tag */}
        <div className="mb-2 flex items-center gap-2">
          <div className="h-[1px] w-4 shrink-0 bg-accent"></div>
          <span className="min-w-0 line-clamp-2 font-mono text-[10px] font-bold uppercase tracking-widest text-accent [overflow-wrap:anywhere]">
            {member.role || 'CORE MEMBER'}
          </span>
        </div>

        {/* Name */}
        <h3 className="line-clamp-3 text-2xl font-bold text-white mb-4 leading-tight [overflow-wrap:anywhere]">
          {member.name}
        </h3>

        {/* Hidden Socials - Slide Up on Hover */}
        {socials.length > 0 && <div className="h-0 overflow-hidden opacity-0 transition-all duration-300 group-hover:h-10 group-hover:opacity-100 group-focus-within:h-10 group-focus-within:opacity-100">
          <div className="flex gap-4">
            {socials.map(({ href, label, Icon }) => (
              <a key={label} href={href} target="_blank" rel="noopener noreferrer"
                aria-label={`${label} profile of ${member.name}`} className="text-gray-400 hover:text-white transition-colors">
                {createElement(Icon, { 'aria-hidden': true })}
              </a>
            ))}
          </div>
        </div>}
      </div>

      {/* 4. Top Right Corner Accent */}
      <div className="absolute top-0 right-0 p-4 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
        <FaArrowRight className="text-white -rotate-45" />
      </div>
    </Motion.div>
  );
};

export default TeamPreviewSection;
